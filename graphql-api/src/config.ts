const { env } = process

// The behavior of Express' trust proxy setting varies based on the type of the argument.
// Parse the environment variable string into the appropriate type.
// https://expressjs.com/en/guide/behind-proxies.html
const parseProxyConfig = (config: any) => {
  if (config.toLowerCase() === 'true') {
    return true
  }
  if (config.toLowerCase() === 'false') {
    return false
  }

  const isNumber = !Number.isNaN(Number(config))
  if (isNumber) {
    return Number(config)
  }

  return config
}

const config: Record<string, any> = {
  NODE_ENV: env.NODE_ENV || 'development',
  // Elasticsearch
  ELASTICSEARCH_URL: env.ELASTICSEARCH_URL,
  ELASTICSEARCH_USERNAME: env.ELASTICSEARCH_USERNAME,
  ELASTICSEARCH_PASSWORD: env.ELASTICSEARCH_PASSWORD,
  ELASTICSEARCH_QUEUE_TIMEOUT: JSON.parse(env.ELASTICSEARCH_QUEUE_TIMEOUT || '30') * 1000,
  ELASTICSEARCH_REQUEST_TIMEOUT: JSON.parse(env.ELASTICSEARCH_REQUEST_TIMEOUT || '60') * 1000,
  // Cache
  REDIS_GROUP_NAME: env.REDIS_GROUP_NAME || 'gnomad',
  REDIS_HOST: env.REDIS_HOST,
  REDIS_PORT: JSON.parse(env.REDIS_PORT || '6379'),
  REDIS_USE_SENTINEL: env.REDIS_USE_SENTINEL,
  REDIS_CACHE_REQUEST_TIMEOUT: JSON.parse(env.REDIS_CACHE_REQUEST_TIMEOUT || '15') * 1000,
  // Web server
  PORT: JSON.parse(env.PORT || '8010'),
  TRUST_PROXY: parseProxyConfig(env.TRUST_PROXY || 'false'),
  // Rate limiting
  MAX_CONCURRENT_ELASTICSEARCH_REQUESTS: JSON.parse(env.MAX_CONCURRENT_ES_REQUESTS || '100'),
  MAX_QUEUED_ELASTICSEARCH_REQUESTS: JSON.parse(env.MAX_QUEUED_ES_REQUESTS || '250'),
  MAX_QUERY_COST: JSON.parse(env.MAX_QUERY_COST || '25'),
  MAX_QUERY_COST_PER_MINUTE: JSON.parse(env.MAX_QUERY_COST_PER_MINUTE || '100'),
  MAX_REQUESTS_PER_MINUTE: JSON.parse(env.MAX_REQUESTS_PER_MINUTE || '30'),

  // JSON caching
  JSON_CACHE_PATH: env.JSON_CACHE_PATH,
  JSON_CACHE_ENABLE_ALL: env.JSON_CACHE_ENABLE_ALL === 'true' || false,
  JSON_CACHE_LARGE_GENES: env.JSON_CACHE_LARGE_GENES === 'true' || false,
  JSON_CACHE_GENES: env.JSON_CACHE_GENES === 'true' || false,
  JSON_CACHE_COMPRESSION: env.JSON_CACHE_COMPRESSION === 'true' || false,
  JSON_CACHE_READ_TIMEOUT: JSON.parse(env.JSON_CACHE_READ_TIMEOUT || '10') * 1000,
  JSON_CACHE_LARGE_GENE_READ_TIMEOUT:
    JSON.parse(env.JSON_CACHE_LARGE_GENE_READ_TIMEOUT || '30') * 1000,
  REDIS_CACHE_PREFIX: env.REDIS_CACHE_PREFIX || '',

  // GCP
  GCP_PROJECT: env.GCP_PROJECT,

  // Parquet datastore
  PARQUET_DATA_STORE_ENABLED: env.PARQUET_DATA_STORE_ENABLED === 'true' || false,
  PARQUET_DATA_ROOT: env.PARQUET_DATA_ROOT,

  PARQUET_ONLY: env.PARQUET_ONLY === 'true' || false,
}

if (config.PARQUET_ONLY && !config.PARQUET_DATA_STORE_ENABLED) {
  throw new Error('PARQUET_ONLY requires PARQUET_DATA_STORE_ENABLED=true')
}

if (
  config.PARQUET_ONLY &&
  (config.REDIS_HOST ||
    config.JSON_CACHE_ENABLE_ALL ||
    config.JSON_CACHE_LARGE_GENES ||
    config.JSON_CACHE_GENES)
) {
  throw new Error('Please disable Redis and JSON data caches in Parquet-only mode')
}

if (
  (config.JSON_CACHE_ENABLE_ALL || config.JSON_CACHE_LARGE_GENES || config.JSON_CACHE_GENES) &&
  !config.JSON_CACHE_PATH
) {
  throw new Error(
    'JSON_CACHE_PATH is required when JSON_CACHE_ENABLE_ALL, JSON_CACHE_LARGE_GENES or JSON_CACHE_GENES is set'
  )
}

if (
  config.JSON_CACHE_PATH?.startsWith('gs://') &&
  ['', '/'].includes(new URL(config.JSON_CACHE_PATH).pathname)
) {
  throw new Error('JSON_CACHE_PATH must name a folder in its bucket, e.g. gs://<bucket>/<folder>')
}

if (config.JSON_CACHE_ENABLE_ALL && config.JSON_CACHE_GENES) {
  throw new Error('JSON_CACHE_ENABLE_ALL and JSON_CACHE_GENES cannot both be set')
}

if (config.JSON_CACHE_GENES && !config.JSON_CACHE_LARGE_GENES) {
  throw new Error(
    'JSON_CACHE_GENES requires JSON_CACHE_LARGE_GENES, so large genes stay out of Redis'
  )
}

const requiredConfig = config.PARQUET_ONLY ? ['PARQUET_DATA_ROOT'] : ['ELASTICSEARCH_URL']

for (const setting of requiredConfig) {
  if (!config[setting]) {
    throw Error(`Missing required configuration: ${setting}`)
  }
}

export default config
