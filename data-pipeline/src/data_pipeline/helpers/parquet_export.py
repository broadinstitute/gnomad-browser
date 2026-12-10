import logging

import hail as hl

logger = logging.getLogger("gnomad_data_pipeline")

CHUNK_MARKERS_DIRECTORY = "_chunks"
SPARK_TEMPORARY_DIRECTORY = "_temporary"


def chunk_marker_path(output_path, label):
    return f"{output_path}/{CHUNK_MARKERS_DIRECTORY}/{label}.done"


def chunk_directory_path(output_path, partition_field, label):
    return f"{output_path}/{partition_field}={label}"


def chunk_is_exported(output_path, partition_field, label):
    return hl.hadoop_exists(chunk_marker_path(output_path, label)) and hl.hadoop_exists(
        chunk_directory_path(output_path, partition_field, label)
    )


def remove_unfinished_chunk(output_path, partition_field, label):
    marker_path = chunk_marker_path(output_path, label)
    chunk_directory = chunk_directory_path(output_path, partition_field, label)

    if hl.hadoop_exists(marker_path):
        logger.warning("%s is marked as exported but %s is missing; exporting it again", label, chunk_directory)
        # Otherwise a failure while exporting it again would leave this marker beside partial output.
        hl.current_backend().fs.remove(marker_path)

    if hl.hadoop_exists(chunk_directory):
        logger.info("removing unfinished export of %s from %s", label, chunk_directory)
        hl.current_backend().fs.rmtree(chunk_directory)


def mark_chunk_exported(output_path, partition_field, label):
    chunk_directory = chunk_directory_path(output_path, partition_field, label)
    if not hl.hadoop_exists(chunk_directory):
        raise RuntimeError(
            f"{label} was not written to {chunk_directory}; chunk labels must match {partition_field} values. "
            "Fix chunk_by and rerun with --overwrite"
        )

    with hl.hadoop_open(chunk_marker_path(output_path, label), "w"):
        pass


def export_table_to_parquet(
    table,
    output_path,
    *,
    drop=None,
    rename=None,
    chunk_by=None,
    partition_count=0,
    partition_fields=None,
    sort_by=None,
    one_file_per_partition=False,
    compression="snappy",
    write_options=None,
    overwrite=False,
    resume=False,
):
    drop = drop or []
    rename = rename or {}
    partition_fields = partition_fields or []
    sort_by = sort_by or []
    write_options = write_options or {}

    if one_file_per_partition and not partition_fields:
        raise ValueError("one_file_per_partition requires partition_fields")

    if resume and overwrite:
        raise ValueError("resume and overwrite cannot be used together")

    if chunk_by and not partition_fields:
        raise ValueError("chunk_by requires partition_fields")

    if resume and not chunk_by:
        raise ValueError("resume requires chunk_by")

    # Validate the config and build the chunks before deleting the existing output.
    fields_to_export = table.key_by().drop(*drop).rename(rename).row.dtype.fields
    missing = (set(partition_fields) | set(sort_by)) - set(fields_to_export)
    if missing:
        raise ValueError(f"There are partition or sort fields not in fields to export: {sorted(missing)}")

    output_exists = hl.hadoop_exists(output_path)
    if output_exists and not (overwrite or resume):
        raise FileExistsError(
            f"{output_path} already exists; rerun with --overwrite to replace it, or --resume if it's a chunked export"
        )

    chunks = chunk_by(table) if chunk_by else [("full table", table)]

    labels = [label for label, _ in chunks]
    if len(set(labels)) != len(labels):
        raise ValueError(f"chunk_by returned duplicate chunk labels: {labels}")

    if output_exists and overwrite:
        hl.current_backend().fs.rmtree(output_path)

    if resume:
        # A killed Spark job can leave staged files here, which the next job's commit would pick up.
        spark_temporary_path = f"{output_path}/{SPARK_TEMPORARY_DIRECTORY}"
        if hl.hadoop_exists(spark_temporary_path):
            hl.current_backend().fs.rmtree(spark_temporary_path)

    for label, chunk in chunks:
        if resume:
            if chunk_is_exported(output_path, partition_fields[0], label):
                logger.info("skipping %s; already exported to %s", label, output_path)
                continue
            remove_unfinished_chunk(output_path, partition_fields[0], label)

        logger.info("exporting %s to %s", label, output_path)

        if partition_count > 0:
            current_partitions = chunk.n_partitions()
            if current_partitions > partition_count:
                chunk = chunk.naive_coalesce(partition_count)
            elif current_partitions < partition_count:
                chunk = chunk.repartition(partition_count, shuffle=True)

        chunk = chunk.key_by().drop(*drop).rename(rename)

        df = chunk.to_spark(flatten=False)

        if one_file_per_partition:
            # Spark writes one file per task for each output directory it has rows for.
            df = df.repartition(*partition_fields)

        if sort_by:
            # Sorting by partition_fields first means Spark doesn't add its own sort before writing.
            df = df.sortWithinPartitions(*partition_fields, *sort_by)

        writer = df.write
        for key, value in write_options.items():
            writer = writer.option(key, value)

        writer.parquet(
            output_path,
            mode="append",
            compression=compression,
            partitionBy=partition_fields or None,
        )

        if chunk_by:
            mark_chunk_exported(output_path, partition_fields[0], label)
