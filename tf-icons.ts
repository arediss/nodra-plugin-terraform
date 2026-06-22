import type { IconSource, IconEntry } from './nodra-plugin-sdk';

/**
 * Maps a Terraform resource type (e.g. "aws_lambda_function") to an icon, reusing
 * the bundled provider icon catalog (via the host SDK), and decides which
 * "plumbing" types to hide.
 */

export type TfIcon = { source: IconSource; ref: string; provider: string };

/** Catalog search threaded in from the host (host.blocks.search). */
export type IconSearch = (query: string, provider?: string) => IconEntry[];

/** Catalog provider id for a TF resource/type prefix. '' = unknown. */
export function tfProvider(type: string): string {
  if (type.startsWith('aws_')) return 'aws';
  if (type.startsWith('google_')) return 'gcp';
  if (type.startsWith('azurerm_') || type.startsWith('azuread_')) return 'azure';
  return '';
}

const PROVIDER_FALLBACK: Record<string, string> = {
  aws: 'logos:aws',
  gcp: 'logos:google-cloud',
  azure: 'logos:microsoft-azure',
};

/**
 * Search term used to look the type up in the icon catalog. A small curated table
 * handles the cases where the TF type name doesn't contain the service's brand name;
 * everything else falls back to a generic derivation (strip provider prefix + common
 * suffixes).
 */
const TYPE_TO_TERM: Record<string, string> = {
  aws_instance: 'EC2',
  aws_db_instance: 'RDS',
  aws_rds_cluster: 'RDS',
  aws_s3_bucket: 'S3',
  aws_lambda_function: 'Lambda',
  aws_dynamodb_table: 'DynamoDB',
  aws_sqs_queue: 'SQS',
  aws_sns_topic: 'SNS',
  aws_vpc: 'VPC',
  aws_subnet: 'VPC',
  aws_lb: 'Elastic Load Balancing',
  aws_alb: 'Elastic Load Balancing',
  aws_elb: 'Elastic Load Balancing',
  aws_cloudfront_distribution: 'CloudFront',
  aws_route53_zone: 'Route 53',
  aws_route53_record: 'Route 53',
  aws_api_gateway_rest_api: 'API Gateway',
  aws_apigatewayv2_api: 'API Gateway',
  aws_ecs_service: 'ECS',
  aws_ecs_cluster: 'ECS',
  aws_ecs_task_definition: 'ECS',
  aws_eks_cluster: 'EKS',
  aws_elasticache_cluster: 'ElastiCache',
  aws_cloudwatch_log_group: 'CloudWatch',
  aws_kms_key: 'KMS',
  aws_secretsmanager_secret: 'Secrets Manager',
  aws_sfn_state_machine: 'Step Functions',
  aws_cloudwatch_event_rule: 'EventBridge',
  aws_efs_file_system: 'EFS',
  aws_kinesis_stream: 'Kinesis',
  google_compute_instance: 'Compute Engine',
  google_storage_bucket: 'Cloud Storage',
  google_sql_database_instance: 'Cloud SQL',
  google_cloudfunctions_function: 'Cloud Functions',
  azurerm_virtual_machine: 'Virtual Machine',
  azurerm_storage_account: 'Storage',
};

/** Generic term: drop the provider prefix and trailing generic words. */
function genericTerm(type: string): string {
  const noProvider = type.replace(/^(aws|google|azurerm|azuread)_/, '');
  const drop = new Set([
    'instance',
    'cluster',
    'table',
    'bucket',
    'function',
    'queue',
    'topic',
    'service',
    'resource',
    'group',
    'config',
    'configuration',
    'v2',
  ]);
  const words = noProvider.split('_').filter((w) => !drop.has(w));
  return (words.length ? words : noProvider.split('_')).join(' ');
}

/** Resolve the best icon for a TF resource type. Never throws. */
export function iconForTfType(type: string, search: IconSearch): TfIcon {
  const provider = tfProvider(type);
  const term = TYPE_TO_TERM[type] ?? genericTerm(type);

  const hit =
    (provider ? search(term, provider)[0] : undefined) ??
    search(term)[0];
  if (hit) return { source: hit.source, ref: hit.ref, provider: hit.provider };

  const fallback = PROVIDER_FALLBACK[provider];
  if (fallback) return { source: 'iconify', ref: fallback, provider };

  return { source: 'iconify', ref: 'mdi:cube-outline', provider };
}

/**
 * "Plumbing" resource types hidden by default so the imported diagram stays
 * readable (IAM, policy attachments, security-group rules, route table wiring…).
 */
const HIDDEN_PATTERNS: RegExp[] = [
  /^aws_iam_/,
  /_policy_attachment$/,
  /_role_policy$/,
  /_security_group_rule$/,
  /^aws_security_group_rule$/,
  /_route_table_association$/,
  /^aws_route$/,
  /^aws_route_table$/,
  /^aws_main_route_table_association$/,
  /^aws_network_acl_rule$/,
  /^aws_lb_listener_rule$/,
  /^aws_iam_policy$/,
  /^aws_iam_role$/,
  /^aws_iam_instance_profile$/,
];

export function isHiddenTfType(type: string): boolean {
  return HIDDEN_PATTERNS.some((re) => re.test(type));
}
