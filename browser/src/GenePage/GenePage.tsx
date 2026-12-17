// @ts-expect-error TS(2307) FIXME: Cannot find module '@fortawesome/fontawesome-free/... Remove this comment to see the full error message
import LeftArrow from '@fortawesome/fontawesome-free/svgs/solid/arrow-circle-left.svg'
// @ts-expect-error TS(2307) FIXME: Cannot find module '@fortawesome/fontawesome-free/... Remove this comment to see the full error message
import RightArrow from '@fortawesome/fontawesome-free/svgs/solid/arrow-circle-right.svg'
import React, { useState, Dispatch, SetStateAction } from 'react'
import styled from 'styled-components'

import { Track } from '@gnomad/region-viewer'
// @ts-expect-error TS(7016) FIXME: Could not find a declaration file for module '@gno... Remove this comment to see the full error message
import { TranscriptPlot } from '@gnomad/track-transcripts'
import { Badge, Button } from '@gnomad/ui'
import MitochondrialRegionConstraintTrack, {
  MitochondrialConstraintRegion,
} from './MitochondrialRegionConstraintTrack'

import {
  DatasetId,
  genesHaveExomeCoverage,
  genesHaveGenomeCoverage,
  labelForDataset,
  hasStructuralVariants,
  ReferenceGenome,
  hasExons,
  isExac,
  hasCopyNumberVariants,
  isV2,
  getTopLevelDataset,
} from '@gnomad/dataset-metadata/metadata'
import ConstraintTable from '../ConstraintTable/ConstraintTable'
import VariantCooccurrenceCountsTable, {
  HeterozygousVariantCooccurrenceCountsPerSeverityAndAf,
  HomozygousVariantCooccurrenceCountsPerSeverityAndAf,
} from './VariantCooccurrenceCountsTable'

import DocumentTitle from '../DocumentTitle'
import GnomadPageHeading from '../GnomadPageHeading'
import InfoButton from '../help/InfoButton'
import Link from '../Link'
import RegionalConstraintTrack from '../RegionalConstraintTrack'
import RegionalMissenseConstraintTrack, {
  RegionalMissenseConstraint,
} from '../RegionalMissenseConstraintTrack'
import RegionCoverageTrack from '../RegionPage/RegionCoverageTrack'
import RegionViewer from '../RegionViewer/ZoomableRegionViewer'
import { useSectionErrorBoundary } from '../SectionErrorBoundary'
import HolidayModeLoadOnRequest from '../HolidayMode'
import { TrackPage, TrackPageSection } from '../TrackPage'
import { useWindowSize } from '../windowSize'

import GeneCoverageTrack from './GeneCoverageTrack'
import GeneFlags from './GeneFlags'
import GeneInfo from './GeneInfo'
import GeneTranscriptsTrack from './GeneTranscriptsTrack'
import MitochondrialGeneCoverageTrack from './MitochondrialGeneCoverageTrack'
import MitochondrialVariantsInGene from './MitochondrialVariantsInGene'
import { getPreferredTranscript } from './preferredTranscript'
import StructuralVariantsInGene from './StructuralVariantsInGene'
import TissueExpressionTrack, { TranscriptWithTissueExpression } from './TissueExpressionTrack'
import VariantsInGene from './VariantsInGene'

import { GnomadConstraint } from '../ConstraintTable/GnomadConstraintTable'
import { ExacConstraint } from '../ConstraintTable/ExacConstraintTable'
import {
  Variant,
  ClinvarVariant,
  StructuralVariant,
  CopyNumberVariant,
} from '../VariantPage/VariantPage'
import CopyNumberVariantsInGene from './CopyNumberVariantsInGene'
import {
  ControlPanel,
  Legend,
  LegendItemWrapper,
  Label,
  CheckboxInput,
  LegendSwatch,
} from '../ChartStyles'
import { logButtonClick } from '../analytics'
import { GtexTissueExpression } from './TranscriptsTissueExpression'

export type ProteinMitochondrialGeneConstraint = {
  exp_lof: number
  exp_mis: number
  exp_syn: number

  obs_lof: number
  obs_mis: number
  obs_syn: number

  oe_lof: number
  oe_lof_lower: number
  oe_lof_upper: number

  oe_mis: number
  oe_mis_lower: number
  oe_mis_upper: number

  oe_syn: number
  oe_syn_lower: number
  oe_syn_upper: number
}

export type RNAMitochondrialGeneConstraint = {
  observed: number
  expected: number
  oe: number
  oe_upper: number
  oe_lower: number
}

export type MitochondrialGeneConstraint =
  | ProteinMitochondrialGeneConstraint
  | RNAMitochondrialGeneConstraint

export type Strand = '+' | '-'

export type GeneMetadata = {
  gene_id: string
  gene_version: string
  symbol: string
  reference_genome: ReferenceGenome
  mane_select_transcript: {
    ensembl_id: string
    ensembl_version: string
    refseq_id: string
    refseq_version: string
  } | null
  canonical_transcript_id: string | null
  flags: string[]
}

export type GeneTranscript = {
  transcript_id: string
  transcript_version: string
  exons: {
    feature_type: string
    start: number
    stop: number
  }[]
  gtex_tissue_expression: GtexTissueExpression | null
}

export type Pext = {
  regions: {
    start: number
    stop: number
    mean: number
    tissues: {
      tissue: string
      value: number
    }[]
  }[]
  flags: string[]
}

export type Gene = GeneMetadata & {
  reference_genome: ReferenceGenome
  name: string | null
  symbol: string
  chrom: string
  strand: Strand
  start: number
  stop: number
  exons: {
    feature_type: string
    start: number
    stop: number
  }[]
  transcripts: GeneTranscript[]
  flags: string[]
  gnomad_constraint: GnomadConstraint | null
  exac_constraint: ExacConstraint | null
  pext: Pext | null
  short_tandem_repeats:
    | {
        id: string
      }[]
    | null
  exac_regional_missense_constraint_regions: any | null
  gnomad_v2_regional_missense_constraint: RegionalMissenseConstraint | null
  variants: Variant[]
  structural_variants: StructuralVariant[]
  copy_number_variants: CopyNumberVariant[]
  clinvar_variants: ClinvarVariant[]
  homozygous_variant_cooccurrence_counts: HomozygousVariantCooccurrenceCountsPerSeverityAndAf
  heterozygous_variant_cooccurrence_counts: HeterozygousVariantCooccurrenceCountsPerSeverityAndAf
  mitochondrial_constraint: MitochondrialGeneConstraint | null
  mitochondrial_missense_constraint_regions: MitochondrialConstraintRegion[] | null
}

const GeneName = styled.span`
  overflow: hidden;
  font-size: 0.75em;
  font-weight: normal;
  text-overflow: ellipsis;
  white-space: nowrap;
`

const GeneInfoColumnWrapper = styled.div`
  display: flex;
  flex-direction: row;
  justify-content: flex-end;
  margin-bottom: 1em;

  @media (max-width: 1200px) {
    flex-direction: column;
    align-items: center;
  }

  /* Matches responsive styles in AttributeList */
  @media (max-width: 600px) {
    align-items: stretch;
  }
`

const GeneInfoColumn = styled.div`
  width: 40%;

  @media (max-width: 1200px) {
    width: 100%;
  }
`

const ConstraintOrCooccurrenceColumn = styled.div`
  width: 55%;

  @media (max-width: 1200px) {
    width: 100%;
  }
`

type TableName = 'constraint' | 'cooccurrence'

type TableSelectorProps = {
  ownTableName: TableName
  selectedTableName: TableName
  setSelectedTableName: Dispatch<SetStateAction<TableName>>
}

// prettier-ignore
const BaseTableSelector = styled.div<TableSelectorProps>

const TableSelector = BaseTableSelector.attrs<TableSelectorProps>(
  ({ setSelectedTableName, ownTableName }) => ({
    onClick: () => {
      if (ownTableName === 'cooccurrence') {
        logButtonClick('User selected variant co-occurrence table on Gene page')
      }
      setSelectedTableName(ownTableName)
    },
  })
)`
  border: 1px solid black;
  border-radius: 0.5em;
  cursor: pointer;
  margin-right: 0.5em;
  padding: 0.25em;

  background-color: ${({ ownTableName, selectedTableName }: TableSelectorProps) =>
    ownTableName === selectedTableName ? '#cbd3da' : 'transparent'};
`

const TableSelectorWrapper = styled.div`
  display: flex;
`

const TrackWrapper = styled.div`
  margin-bottom: 1em;
`

const ToggleTranscriptsPanel = styled.div`
  display: flex;
  flex-direction: row-reverse;
  justify-content: space-between;
  align-items: center;
  box-sizing: border-box;
  width: 100%;
  height: 50px;
  padding-right: 5px;

  button {
    width: 70px;
    height: auto;
    padding-right: 0.25em;
    padding-left: 0.25em;
  }

  svg {
    fill: #424242;
  }
`

const CompositeTranscriptPlotWrapper = styled.div`
  display: flex;
  align-items: center;
  height: 50px;
`

const transcriptFeatureAttributes = {
  exon: {
    fill: '#bdbdbd',
    height: 4,
  },
  CDS: {
    fill: '#424242',
    height: 10,
  },
  UTR: {
    fill: '#424242',
    height: 4,
  },
}

type Props = {
  datasetId: DatasetId
  gene: Gene
  geneId: string
}

const GenePage = ({ datasetId, gene, geneId }: Props) => {
  const hasCDS = gene.exons.some((exon) => exon.feature_type === 'CDS')

  const [includeNonCodingTranscripts, setIncludeNonCodingTranscripts] = useState(!hasCDS)
  const [includeUTRs, setIncludeUTRs] = useState(false)
  const [showTranscripts, setShowTranscripts] = useState(false)
  const [selectedTableName, setSelectedTableName] = useState<TableName>('constraint')

  const { width: windowWidth } = useWindowSize()
  const isSmallScreen = windowWidth < 900

  // Subtract 30px for padding on Page component
  const regionViewerWidth = windowWidth - 30

  const cdsCompositeExons = gene.exons.filter((exon) => exon.feature_type === 'CDS')
  const hasCodingExons = cdsCompositeExons.length > 0
  const hasUTRs = gene.exons.some((exon) => exon.feature_type === 'UTR')
  const hasNonCodingTranscripts = gene.transcripts.some(
    (tx) => !tx.exons.some((exon) => exon.feature_type === 'CDS')
  )

  const regionViewerRegions = !hasExons(datasetId)
    ? [
        {
          start: Math.max(1, gene.start - 75),
          stop: gene.stop + 75,
        },
      ]
    : gene.exons
        .filter(
          (exon) =>
            exon.feature_type === 'CDS' ||
            (exon.feature_type === 'UTR' && includeUTRs) ||
            (exon.feature_type === 'exon' && includeNonCodingTranscripts)
        )
        .map((exon) => ({
          start: Math.max(1, exon.start - 75),
          stop: exon.stop + 75,
        }))

  const [zoomRegion, setZoomRegion] = useState(null)

  const { preferredTranscriptId, preferredTranscriptDescription } = getPreferredTranscript(gene)

  const wrapWithSectionErrorBoundary = useSectionErrorBoundary(
    `gene ${gene.symbol} (${gene.gene_id})`,
    datasetId,
    [gene.gene_id, datasetId]
  )
  const currentPageKey = `${gene.gene_id}-${datasetId}`

  return (
    <TrackPage>
      <TrackPageSection>
        <DocumentTitle title={`${gene.symbol} | ${labelForDataset(datasetId)}`} />
        <GnomadPageHeading
          selectedDataset={datasetId}
          datasetOptions={{
            includeShortVariants: true,
            includeStructuralVariants: gene.chrom !== 'M',
            includeCopyNumberVariants: true,
            includeExac: gene.chrom !== 'M',
            includeGnomad2: gene.chrom !== 'M',
            includeGnomad3: true,
            includeGnomad3Subsets: gene.chrom !== 'M',
            includeGnomad4Subsets: true,
          }}
        >
          {gene.symbol} <GeneName>{gene.name}</GeneName>
        </GnomadPageHeading>
        <GeneInfoColumnWrapper>
          <GeneInfoColumn>
            {wrapWithSectionErrorBoundary(
              'Gene information',
              <>
                {/* @ts-expect-error TS(2741) FIXME: Property 'gencode_symbol' is missing in type '{ ge... Remove this comment to see the full error message */}
                <GeneInfo gene={gene} />
                <GeneFlags gene={gene} />
                {gene.short_tandem_repeats && gene.short_tandem_repeats.length > 0 && (
                  <p>
                    <Badge level="info">Note</Badge> Data is available for a{' '}
                    <Link to={`/short-tandem-repeat/${gene.short_tandem_repeats[0].id}`}>
                      tandem repeat locus
                    </Link>{' '}
                    in this gene.
                  </p>
                )}
              </>
            )}
          </GeneInfoColumn>
          <ConstraintOrCooccurrenceColumn>
            <TableSelectorWrapper>
              <TableSelector
                selectedTableName={selectedTableName}
                ownTableName="constraint"
                setSelectedTableName={setSelectedTableName}
              >
                Constraint
                <InfoButton
                  topic={gene.chrom === 'M' ? 'mitochondrial-constraint' : 'constraint'}
                />
              </TableSelector>
              <TableSelector
                selectedTableName={selectedTableName}
                setSelectedTableName={setSelectedTableName}
                ownTableName="cooccurrence"
              >
                Variant co-occurrence <InfoButton topic="variant-cooccurrence-table" />
              </TableSelector>
            </TableSelectorWrapper>
            {selectedTableName === 'constraint'
              ? wrapWithSectionErrorBoundary(
                  'Constraint',
                  <ConstraintTable datasetId={datasetId} geneOrTranscript={gene} />,
                  [selectedTableName]
                )
              : wrapWithSectionErrorBoundary(
                  'Variant co-occurrence',
                  <VariantCooccurrenceCountsTable
                    datasetId={datasetId}
                    heterozygous_variant_cooccurrence_counts={
                      gene.heterozygous_variant_cooccurrence_counts!
                    }
                    homozygous_variant_cooccurrence_counts={
                      gene.homozygous_variant_cooccurrence_counts!
                    }
                  />,
                  [selectedTableName]
                )}
          </ConstraintOrCooccurrenceColumn>
        </GeneInfoColumnWrapper>
      </TrackPageSection>
      <RegionViewer
        contextType="gene"
        leftPanelWidth={115}
        width={regionViewerWidth}
        regions={regionViewerRegions}
        rightPanelWidth={isSmallScreen ? 0 : 80}
        renderOverview={({ scalePosition, width: overviewWidth }: any) => (
          <TranscriptPlot
            height={10}
            scalePosition={scalePosition}
            showNonCodingExons={includeNonCodingTranscripts}
            showUTRs={includeUTRs}
            transcript={{ exons: gene.exons }}
            width={overviewWidth}
          />
        )}
        zoomDisabled={!hasExons(datasetId)}
        zoomRegion={zoomRegion}
        onChangeZoomRegion={setZoomRegion}
      >
        <HolidayModeLoadOnRequest section="coverage" currentPageKey={currentPageKey}>
          {/* eslint-disable-next-line no-nested-ternary */}
          {!hasExons(datasetId)
            ? wrapWithSectionErrorBoundary(
                'Gene coverage',
                <RegionCoverageTrack
                  chrom={gene.chrom}
                  datasetId={datasetId}
                  includeExomeCoverage={false}
                  start={gene.start}
                  stop={gene.stop}
                />
              )
            : gene.chrom === 'M'
            ? wrapWithSectionErrorBoundary(
                'Gene coverage',
                <MitochondrialGeneCoverageTrack datasetId={datasetId} geneId={geneId} />
              )
            : wrapWithSectionErrorBoundary(
                'Gene coverage',
                <GeneCoverageTrack
                  datasetId={datasetId}
                  geneId={geneId}
                  includeExomeCoverage={genesHaveExomeCoverage(datasetId)}
                  includeGenomeCoverage={genesHaveGenomeCoverage(datasetId)}
                />
              )}
        </HolidayModeLoadOnRequest>

        {/* @ts-expect-error TS(2769) FIXME: No overload matches this call. */}
        <ControlPanel marginLeft={100} width={regionViewerWidth - 100 - (isSmallScreen ? 0 : 80)}>
          Include:
          <Legend>
            <LegendItemWrapper>
              <Label htmlFor="include-cds-regions">
                <CheckboxInput
                  checked={hasCodingExons}
                  disabled
                  id="include-cds-regions"
                  onChange={() => {}}
                />
                Coding regions (CDS)
                <LegendSwatch
                  color={transcriptFeatureAttributes.CDS.fill}
                  // @ts-expect-error TS(2769) FIXME: No overload matches this call.
                  height={transcriptFeatureAttributes.CDS.height}
                />
              </Label>
            </LegendItemWrapper>

            <LegendItemWrapper>
              <Label htmlFor="include-utr-regions">
                <CheckboxInput
                  checked={includeUTRs}
                  disabled={!hasUTRs}
                  id="include-utr-regions"
                  onChange={(e: any) => {
                    setIncludeUTRs(e.target.checked)
                  }}
                />
                Untranslated regions (UTRs)
                <LegendSwatch
                  color={transcriptFeatureAttributes.UTR.fill}
                  // @ts-expect-error TS(2769) FIXME: No overload matches this call.
                  height={transcriptFeatureAttributes.UTR.height}
                />
              </Label>
            </LegendItemWrapper>

            <LegendItemWrapper>
              <Label htmlFor="include-nc-transcripts">
                <CheckboxInput
                  checked={includeNonCodingTranscripts}
                  disabled={!hasNonCodingTranscripts || (!hasCodingExons && !hasUTRs)}
                  id="include-nc-transcripts"
                  onChange={(e: any) => {
                    setIncludeNonCodingTranscripts(e.target.checked)
                  }}
                />
                Non-coding transcripts
                <LegendSwatch
                  color={transcriptFeatureAttributes.exon.fill}
                  // @ts-expect-error TS(2769) FIXME: No overload matches this call.
                  height={transcriptFeatureAttributes.exon.height}
                />
              </Label>
            </LegendItemWrapper>
          </Legend>
        </ControlPanel>

        <TrackWrapper>
          <Track
            renderLeftPanel={() => {
              return (
                <ToggleTranscriptsPanel>
                  <img
                    alt={`${gene.strand === '-' ? 'Negative' : 'Positive'} strand`}
                    src={gene.strand === '-' ? LeftArrow : RightArrow}
                    height={20}
                    width={20}
                  />
                  {gene.chrom === 'M' ? (
                    'Transcript'
                  ) : (
                    <Button
                      onClick={() => {
                        setShowTranscripts((prevShowTranscripts) => !prevShowTranscripts)
                      }}
                    >
                      {showTranscripts ? 'Hide' : 'Show'} transcripts
                    </Button>
                  )}
                </ToggleTranscriptsPanel>
              )
            }}
          >
            {({ scalePosition, width: trackWidth }: any) =>
              wrapWithSectionErrorBoundary(
                'Transcript composite plot',
                <CompositeTranscriptPlotWrapper>
                  <TranscriptPlot
                    height={20}
                    scalePosition={scalePosition}
                    showNonCodingExons={includeNonCodingTranscripts}
                    showUTRs={includeUTRs}
                    transcript={{ exons: gene.exons }}
                    width={trackWidth}
                  />
                </CompositeTranscriptPlotWrapper>
              )
            }
          </Track>
        </TrackWrapper>

        {showTranscripts &&
          wrapWithSectionErrorBoundary(
            'Transcripts',
            <TrackWrapper>
              <GeneTranscriptsTrack
                datasetId={datasetId}
                isTissueExpressionAvailable={!!gene.pext}
                gene={gene}
                includeNonCodingTranscripts={includeNonCodingTranscripts}
                includeUTRs={includeUTRs}
                preferredTranscriptId={preferredTranscriptId}
                preferredTranscriptDescription={preferredTranscriptDescription}
              />
            </TrackWrapper>,
            [includeNonCodingTranscripts, includeUTRs]
          )}

        {gene.chrom.startsWith('M') &&
          wrapWithSectionErrorBoundary(
            'Mitochondrial region constraint',
            <MitochondrialRegionConstraintTrack
              constraintRegions={gene.mitochondrial_missense_constraint_regions}
              exons={gene.exons}
              geneSymbol={gene.symbol}
            />
          )}

        {hasCodingExons &&
          gene.chrom !== 'M' &&
          gene.pext &&
          wrapWithSectionErrorBoundary(
            'Tissue expression',
            <TissueExpressionTrack
              exons={cdsCompositeExons}
              expressionRegions={gene.pext.regions}
              flags={gene.pext.flags}
              transcripts={gene.transcripts as TranscriptWithTissueExpression[]} // if a gene has pext, it has gtex
              preferredTranscriptId={preferredTranscriptId}
              preferredTranscriptDescription={preferredTranscriptDescription}
              topLevelDataset={getTopLevelDataset(datasetId)}
            />
          )}

        {isExac(datasetId) &&
          gene.exac_regional_missense_constraint_regions &&
          wrapWithSectionErrorBoundary(
            'Regional missense constraint (ExAC)',
            <RegionalConstraintTrack
              height={15}
              regions={gene.exac_regional_missense_constraint_regions}
            />
          )}

        {isV2(datasetId) &&
          wrapWithSectionErrorBoundary(
            'Regional missense constraint (gnomAD v2)',
            <RegionalMissenseConstraintTrack
              regionalMissenseConstraint={gene.gnomad_v2_regional_missense_constraint}
              gene={gene}
            />
          )}

        <HolidayModeLoadOnRequest section="variants" currentPageKey={currentPageKey}>
          {/* eslint-disable-next-line no-nested-ternary */}
          {hasStructuralVariants(datasetId)
            ? wrapWithSectionErrorBoundary(
                'Variants',
                <StructuralVariantsInGene
                  datasetId={datasetId}
                  gene={gene}
                  zoomRegion={zoomRegion}
                />
              )
            : // eslint-disable-next-line no-nested-ternary
            hasCopyNumberVariants(datasetId)
            ? wrapWithSectionErrorBoundary(
                'Variants',
                <CopyNumberVariantsInGene
                  datasetId={datasetId}
                  gene={gene}
                  zoomRegion={zoomRegion}
                />
              )
            : gene.chrom === 'M'
            ? wrapWithSectionErrorBoundary(
                'Variants',
                <MitochondrialVariantsInGene
                  datasetId={datasetId}
                  gene={gene}
                  zoomRegion={zoomRegion}
                />
              )
            : wrapWithSectionErrorBoundary(
                'Variants',
                <VariantsInGene
                  datasetId={datasetId}
                  gene={gene}
                  includeNonCodingTranscripts={includeNonCodingTranscripts}
                  includeUTRs={includeUTRs}
                  zoomRegion={zoomRegion}
                  hasOnlyNonCodingTranscripts={!hasCodingExons && hasNonCodingTranscripts}
                />
              )}
        </HolidayModeLoadOnRequest>
      </RegionViewer>
    </TrackPage>
  )
}

export default GenePage
