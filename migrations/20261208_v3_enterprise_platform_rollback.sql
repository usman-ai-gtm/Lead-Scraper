-- ============================================================================
-- USMAN AI GTM — v3 Enterprise Platform Rollback Script
-- Removes ONLY v3 tables. Preserves 100% of original 70 production tables.
-- ============================================================================

DROP TABLE IF EXISTS workspace_members CASCADE;
DROP TABLE IF EXISTS crm_notes_tasks CASCADE;
DROP TABLE IF EXISTS integration_logs CASCADE;
DROP TABLE IF EXISTS webhook_endpoints CASCADE;
DROP TABLE IF EXISTS developer_api_keys CASCADE;
DROP TABLE IF EXISTS integration_connections CASCADE;
DROP TABLE IF EXISTS ai_agent_executions CASCADE;
DROP TABLE IF EXISTS ai_agent_memory CASCADE;
DROP TABLE IF EXISTS ai_agent_knowledge_docs CASCADE;
DROP TABLE IF EXISTS ai_agents CASCADE;
DROP TABLE IF EXISTS workflow_webhook_tokens CASCADE;
DROP TABLE IF EXISTS workflow_node_runs CASCADE;
DROP TABLE IF EXISTS workflow_executions CASCADE;
DROP TABLE IF EXISTS workflow_versions CASCADE;
DROP TABLE IF EXISTS workflow_definitions CASCADE;
DROP TABLE IF EXISTS feature_access_audit_logs CASCADE;
DROP TABLE IF EXISTS usage_counters CASCADE;
DROP TABLE IF EXISTS usage_limits CASCADE;
DROP TABLE IF EXISTS feature_overrides CASCADE;
DROP TABLE IF EXISTS legacy_migration_logs CASCADE;
DROP TABLE IF EXISTS subscription_history CASCADE;
DROP TABLE IF EXISTS customer_subscriptions CASCADE;
DROP TABLE IF EXISTS platform_release_flags CASCADE;
DROP TABLE IF EXISTS plan_quota_defaults CASCADE;
DROP TABLE IF EXISTS plan_features CASCADE;
DROP TABLE IF EXISTS feature_catalog CASCADE;
DROP TABLE IF EXISTS plan_prices CASCADE;
DROP TABLE IF EXISTS plans CASCADE;
