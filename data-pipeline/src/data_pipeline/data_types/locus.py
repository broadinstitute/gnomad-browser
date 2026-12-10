import hail as hl

POSBIN_SIZE = 1_000_000


def normalized_contig(contig: hl.expr.StringExpression) -> hl.expr.StringExpression:
    return hl.rbind(hl.str(contig).replace("^chr", ""), lambda c: hl.if_else(c == "MT", "M", c))


def contig_number(contig: hl.expr.StringExpression) -> hl.expr.Int32Expression:
    return hl.bind(
        lambda contig: (
            hl.case().when(contig == "X", 23).when(contig == "Y", 24).when(contig == "M", 25).default(hl.int(contig))
        ),
        normalized_contig(contig),
    )


def x_position(locus: hl.expr.LocusExpression) -> hl.expr.Int64Expression:
    return hl.int64(contig_number(locus.contig)) * 1_000_000_000 + locus.position


def posbin(position: hl.expr.Int32Expression) -> hl.expr.Int64Expression:
    return (hl.int64(position) - 1) // POSBIN_SIZE


def chunk_by_contig(ds: hl.Table):
    # Filtering on the raw contig rather than the label lets Hail read only that contig's rows.
    labeled_contigs = ds.aggregate(
        hl.agg.collect_as_set(hl.tuple([normalized_contig(ds.locus.contig), ds.locus.contig]))
    )

    chunks = []
    for label, contig in sorted(labeled_contigs):
        chunks.append((label, ds.filter(ds.locus.contig == contig)))

    return chunks
