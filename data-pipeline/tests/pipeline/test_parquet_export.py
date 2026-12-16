import shutil
from collections import Counter, defaultdict

import hail as hl
import pytest
from pyspark.sql import DataFrameWriter, SparkSession
from pyspark.sql.functions import input_file_name

from data_pipeline.data_types.locus import chunk_by_contig, posbin
from data_pipeline.data_types.variant import annotate_parquet_variant_location
from data_pipeline.helpers.parquet_export import export_table_to_parquet

SCHEMA = hl.tstruct(
    locus=hl.tlocus("GRCh38"),
    alleles=hl.tarray(hl.tstr),
    chrom=hl.tstr,
    pos=hl.tint32,
    ref=hl.tstr,
    alt=hl.tstr,
    posbin=hl.tint64,
    rsids=hl.tset(hl.tstr),
)


def make_variants(*loci):
    rows = [
        {
            "locus": hl.Locus(contig, position, "GRCh38"),
            "alleles": ["A", "C"],
            "chrom": contig.replace("chr", ""),
            "pos": position,
            "ref": "A",
            "alt": "C",
            "posbin": (position - 1) // 1_000_000,
            "rsids": {"rs1"},
        }
        for contig, position in loci
    ]
    return hl.Table.parallelize(rows, schema=SCHEMA, key=["locus", "alleles"])


def export_variants(ds, output_path, drop=["locus", "alleles"], **kwargs):
    export_table_to_parquet(
        ds,
        output_path,
        drop=drop,
        chunk_by=chunk_by_contig,
        partition_fields=["chrom", "posbin"],
        sort_by=["pos", "ref", "alt"],
        **kwargs,
    )


def read_exported_loci(output_path):
    rows = SparkSession.builder.getOrCreate().read.parquet(str(output_path)).collect()
    return sorted((str(row.chrom), row.pos) for row in rows)


@pytest.mark.parametrize(
    ("position", "expected"),
    [(1, 0), (1_000_000, 0), (1_000_001, 1), (2_000_001, 2)],
)
def test_posbin(position, expected):
    result = posbin(hl.int32(position))
    assert result.dtype == hl.tint64
    assert hl.eval(result) == expected


def test_annotate_parquet_variant_location():
    ds = make_variants(("chr22", 1_000_001)).select("rsids")

    row = annotate_parquet_variant_location(ds).collect()[0]

    assert (row.chrom, row.pos, row.ref, row.alt, row.posbin) == ("22", 1_000_001, "A", "C", 1)


def test_chunk_by_contig_splits_by_contig():
    ds = make_variants(("chr1", 1), ("chr1", 2), ("chr22", 1), ("chrM", 1))

    chunks = chunk_by_contig(ds)

    assert [(label, chunk.count()) for label, chunk in chunks] == [("1", 2), ("22", 1), ("M", 1)]


def test_export_checks_config_before_deleting_old_output(tmp_path):
    output_path = tmp_path / "variants"
    output_path.mkdir()
    (output_path / "old.parquet").touch()

    with pytest.raises(IndexError, match="no field"):
        export_variants(
            make_variants(("chr1", 1)), str(output_path), drop=["locus", "alleles", "misspelled"], overwrite=True
        )

    assert (output_path / "old.parquet").exists()


def test_export_writes_each_row_once_and_sorted(tmp_path):
    ds = make_variants(("chr1", 3), ("chr1", 1), ("chr22", 2_000_001), ("chr22", 5))
    output_path = str(tmp_path / "variants")

    # A second export must replace the first, not add to it.
    for _ in range(2):
        export_variants(ds, output_path, rename={"rsids": "rs_ids"}, overwrite=True)

    df = SparkSession.builder.getOrCreate().read.parquet(output_path).withColumn("file", input_file_name())
    rows = df.collect()

    assert "rs_ids" in df.columns
    assert "locus" not in df.columns
    assert sorted((str(row.chrom), row.pos) for row in rows) == [("1", 1), ("1", 3), ("22", 5), ("22", 2_000_001)]

    positions_by_file = defaultdict(list)
    for row in rows:
        positions_by_file[row.file].append(row.pos)
    assert all(positions == sorted(positions) for positions in positions_by_file.values())


def test_export_refuses_to_replace_existing_output_without_overwrite(tmp_path):
    output_path = tmp_path / "variants"
    output_path.mkdir()
    (output_path / "old.parquet").touch()

    with pytest.raises(FileExistsError, match="already exists"):
        export_variants(make_variants(("chr1", 1)), str(output_path))

    assert (output_path / "old.parquet").exists()


@pytest.mark.parametrize("fields", [{"sort_by": ["misspelled"]}, {"partition_fields": ["locus"]}])
def test_export_rejects_fields_missing_from_exported_table(tmp_path, fields):
    with pytest.raises(ValueError, match="There are partition or sort fields not in fields to export:"):
        export_table_to_parquet(
            make_variants(("chr1", 1)), str(tmp_path / "variants"), drop=["locus", "alleles"], **fields
        )


def test_export_writes_one_file_per_partition_directory(tmp_path):
    loci = [("chr1", position) for position in range(999_990, 1_000_010)]
    output_path = tmp_path / "variants"

    # Several Hail partitions per posbin, which would otherwise each write a file into it.
    export_variants(make_variants(*loci), str(output_path), partition_count=4, one_file_per_partition=True)

    files_per_directory = Counter(path.parent for path in output_path.glob("*/*/*.parquet"))
    assert sorted(directory.name for directory in files_per_directory) == ["posbin=0", "posbin=1"]
    assert set(files_per_directory.values()) == {1}


def test_export_rejects_one_file_per_partition_without_partition_fields(tmp_path):
    with pytest.raises(ValueError, match="one_file_per_partition requires partition_fields"):
        export_table_to_parquet(
            make_variants(("chr1", 1)),
            str(tmp_path / "variants"),
            drop=["locus", "alleles"],
            one_file_per_partition=True,
        )


def read_column_chunks(parquet_file, column):
    """Return (codec, page count) for each row group's chunk of `column`, read with parquet-mr."""
    spark = SparkSession.builder.getOrCreate()
    jvm = spark._jvm
    input_file = jvm.org.apache.parquet.hadoop.util.HadoopInputFile.fromPath(
        jvm.org.apache.hadoop.fs.Path(str(parquet_file)), spark._jsc.hadoopConfiguration()
    )
    reader = jvm.org.apache.parquet.hadoop.ParquetFileReader.open(input_file)
    try:
        return [
            (chunk.getCodec().name(), reader.readOffsetIndex(chunk).getPageCount())
            for block in reader.getFooter().getBlocks()
            for chunk in block.getColumns()
            if chunk.getPath().toDotString() == column
        ]
    finally:
        reader.close()


def test_export_passes_compression_and_write_options_to_the_writer(tmp_path):
    output_path = tmp_path / "variants"

    export_variants(
        make_variants(*[("chr1", position) for position in range(1, 301)]),
        str(output_path),
        partition_count=1,
        compression="zstd",
        write_options={"parquet.page.row.count.limit": 100},
    )

    [parquet_file] = output_path.glob("*/*/*.parquet")
    [(codec, page_count)] = read_column_chunks(parquet_file, "pos")
    assert codec == "ZSTD"
    assert page_count >= 3


def test_export_without_chunks_coalesces_partitions(tmp_path):
    ds = make_variants(("chr1", 1), ("chr1", 2), ("chr22", 1))
    output_path = tmp_path / "clinvar"

    export_table_to_parquet(
        ds, str(output_path), drop=["locus", "alleles"], partition_count=1, partition_fields=["chrom"]
    )

    assert read_exported_loci(output_path) == [("1", 1), ("1", 2), ("22", 1)]

    files_per_chrom = Counter(path.parent.name for path in output_path.glob("*/*.parquet"))
    assert files_per_chrom == {"chrom=1": 1, "chrom=22": 1}
    assert not (output_path / "_chunks").exists()


def test_chunked_export_marks_each_chunk_as_exported(tmp_path):
    output_path = tmp_path / "variants"

    export_variants(make_variants(("chr1", 1), ("chr22", 1)), str(output_path))

    assert sorted(path.name for path in (output_path / "_chunks").glob("*.done")) == ["1.done", "22.done"]
    assert read_exported_loci(output_path) == [("1", 1), ("22", 1)]


def test_resume_skips_exported_chunks(tmp_path):
    output_path = tmp_path / "variants"
    export_variants(make_variants(("chr1", 1)), str(output_path))
    chr1_files_before = set((output_path / "chrom=1").rglob("*"))

    export_variants(make_variants(("chr1", 1), ("chr22", 1)), str(output_path), resume=True)

    assert set((output_path / "chrom=1").rglob("*")) == chr1_files_before
    assert read_exported_loci(output_path) == [("1", 1), ("22", 1)]


def test_resume_without_existing_output_exports_every_chunk(tmp_path):
    output_path = tmp_path / "variants"

    export_variants(make_variants(("chr1", 1), ("chr22", 1)), str(output_path), resume=True)

    assert read_exported_loci(output_path) == [("1", 1), ("22", 1)]


def test_resume_replaces_chunk_without_marker(tmp_path):
    output_path = tmp_path / "variants"
    export_variants(make_variants(("chr22", 1)), str(output_path))
    (output_path / "_chunks" / "22.done").unlink()

    export_variants(make_variants(("chr22", 1), ("chr22", 2)), str(output_path), resume=True)

    assert read_exported_loci(output_path) == [("22", 1), ("22", 2)]
    assert (output_path / "_chunks" / "22.done").exists()


def test_resume_exports_chunk_marked_as_exported_but_missing(tmp_path):
    ds = make_variants(("chr1", 1), ("chr22", 1))
    output_path = tmp_path / "variants"
    export_variants(ds, str(output_path))
    shutil.rmtree(output_path / "chrom=22")

    export_variants(ds, str(output_path), resume=True)

    assert read_exported_loci(output_path) == [("1", 1), ("22", 1)]
    assert (output_path / "_chunks" / "22.done").exists()


def test_resume_removes_marker_of_missing_chunk_before_exporting_it_again(tmp_path, monkeypatch):
    ds = make_variants(("chr22", 1))
    output_path = tmp_path / "variants"
    export_variants(ds, str(output_path))
    shutil.rmtree(output_path / "chrom=22")

    def fail_write(*args, **kwargs):
        raise RuntimeError("write failed")

    monkeypatch.setattr(DataFrameWriter, "parquet", fail_write)

    with pytest.raises(RuntimeError, match="write failed"):
        export_variants(ds, str(output_path), resume=True)

    assert not (output_path / "_chunks" / "22.done").exists()


def test_resume_removes_stale_spark_temporary_directory(tmp_path):
    ds = make_variants(("chr1", 1))
    output_path = tmp_path / "variants"
    export_variants(ds, str(output_path))
    stale_file = output_path / "_temporary" / "0" / "stale.parquet"
    stale_file.parent.mkdir(parents=True)
    stale_file.touch()

    # Every chunk is already exported, so no Spark job runs to clean up the directory itself.
    export_variants(ds, str(output_path), resume=True)

    assert not (output_path / "_temporary").exists()


@pytest.mark.parametrize(
    ("options", "message"),
    [
        ({"chunk_by": chunk_by_contig}, "chunk_by requires partition_fields"),
        (
            {"chunk_by": chunk_by_contig, "partition_fields": ["chrom"], "resume": True, "overwrite": True},
            "resume and overwrite cannot be used together",
        ),
        ({"partition_fields": ["chrom"], "resume": True}, "resume requires chunk_by"),
        (
            {"chunk_by": lambda table: [("1", table), ("1", table)], "partition_fields": ["chrom"]},
            "duplicate chunk labels",
        ),
    ],
)
def test_export_rejects_invalid_chunking_options(tmp_path, options, message):
    with pytest.raises(ValueError, match=message):
        export_table_to_parquet(
            make_variants(("chr1", 1)), str(tmp_path / "variants"), drop=["locus", "alleles"], **options
        )


def test_export_rejects_chunk_labels_that_do_not_match_partition_values(tmp_path):
    ds = make_variants(("chr1", 1))

    with pytest.raises(RuntimeError, match="chunk labels must match chrom values"):
        export_table_to_parquet(
            ds,
            str(tmp_path / "variants"),
            drop=["locus", "alleles"],
            chunk_by=lambda table: [("chr1", table)],
            partition_fields=["chrom"],
        )
