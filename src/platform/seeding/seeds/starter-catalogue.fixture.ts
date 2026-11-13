/**
 * NG-759-P14 — versioned starter catalogue fixture (Software & Technology template).
 * Consumed by cold first-install seed only. Deterministic UUIDs for idempotent retries.
 */

export const STARTER_CATALOGUE_SEED_VERSION = 1;

export type StarterEntityFixture = {
  seedKey: string;
  id: string;
  type: 'PRODUCT' | 'SERVICE' | 'COMPONENT';
  name: string;
  description: string;
};

export type StarterVersionFixture = {
  id: string;
  productSeedKey: string;
  name: string;
  status: 'PLANNED' | 'RELEASED' | 'ARCHIVED';
};

export type StarterEdgeFixture = {
  relationshipType: 'PRODUCT_SERVICE' | 'PRODUCT_COMPONENT' | 'SERVICE_COMPONENT';
  sourceSeedKey: string;
  targetSeedKey: string;
};

export const STARTER_ENTITIES: StarterEntityFixture[] = [
  {
    seedKey: 'sample.product.customer_portal',
    id: 'c7590140-0001-4000-8000-000000000001',
    type: 'PRODUCT',
    name: 'Customer Portal',
    description: 'Customer-facing web application for accessing accounts and services.',
  },
  {
    seedKey: 'sample.product.mobile_app',
    id: 'c7590140-0001-4000-8000-000000000002',
    type: 'PRODUCT',
    name: 'Mobile App',
    description: 'Mobile access on iOS and Android.',
  },
  {
    seedKey: 'sample.product.internal_management',
    id: 'c7590140-0001-4000-8000-000000000003',
    type: 'PRODUCT',
    name: 'Internal Management Platform',
    description: 'Internal application for customer, operations, and reporting management.',
  },
  {
    seedKey: 'sample.service.authentication',
    id: 'c7590140-0002-4000-8000-000000000001',
    type: 'SERVICE',
    name: 'Authentication Service',
    description: 'Login, identity and access services.',
  },
  {
    seedKey: 'sample.service.notifications',
    id: 'c7590140-0002-4000-8000-000000000002',
    type: 'SERVICE',
    name: 'Notification Service',
    description: 'Email and application notifications.',
  },
  {
    seedKey: 'sample.service.reporting',
    id: 'c7590140-0002-4000-8000-000000000003',
    type: 'SERVICE',
    name: 'Reporting Service',
    description: 'Business reporting and insights.',
  },
  {
    seedKey: 'sample.service.payments',
    id: 'c7590140-0002-4000-8000-000000000004',
    type: 'SERVICE',
    name: 'Payment Service',
    description: 'Customer payments and external processor integration.',
  },
  {
    seedKey: 'sample.service.hosting',
    id: 'c7590140-0002-4000-8000-000000000005',
    type: 'SERVICE',
    name: 'Hosting Service',
    description: 'Application and infrastructure hosting.',
  },
  {
    seedKey: 'sample.component.web_frontend',
    id: 'c7590140-0003-4000-8000-000000000001',
    type: 'COMPONENT',
    name: 'Web Frontend',
    description: 'Browser-based UI implementation.',
  },
  {
    seedKey: 'sample.component.mobile_frontend',
    id: 'c7590140-0003-4000-8000-000000000002',
    type: 'COMPONENT',
    name: 'Mobile Frontend',
    description: 'Mobile client implementation.',
  },
  {
    seedKey: 'sample.component.backend_api',
    id: 'c7590140-0003-4000-8000-000000000003',
    type: 'COMPONENT',
    name: 'Backend API',
    description: 'Shared API/business logic.',
  },
  {
    seedKey: 'sample.component.postgresql',
    id: 'c7590140-0003-4000-8000-000000000004',
    type: 'COMPONENT',
    name: 'PostgreSQL Database',
    description: 'Persistent application data.',
  },
  {
    seedKey: 'sample.component.authentication_module',
    id: 'c7590140-0003-4000-8000-000000000005',
    type: 'COMPONENT',
    name: 'Authentication Module',
    description: 'Login and access-control implementation.',
  },
  {
    seedKey: 'sample.component.email_worker',
    id: 'c7590140-0003-4000-8000-000000000006',
    type: 'COMPONENT',
    name: 'Email Worker',
    description: 'Background email processing.',
  },
  {
    seedKey: 'sample.component.reporting_engine',
    id: 'c7590140-0003-4000-8000-000000000007',
    type: 'COMPONENT',
    name: 'Reporting Engine',
    description: 'Report generation and processing.',
  },
  {
    seedKey: 'sample.component.payment_integration',
    id: 'c7590140-0003-4000-8000-000000000008',
    type: 'COMPONENT',
    name: 'Payment Integration',
    description: 'External payment provider connector.',
  },
];

export const STARTER_VERSIONS: StarterVersionFixture[] = [
  {
    id: 'c7590140-0004-4000-8000-000000000001',
    productSeedKey: 'sample.product.customer_portal',
    name: '1.0.0',
    status: 'RELEASED',
  },
  {
    id: 'c7590140-0004-4000-8000-000000000002',
    productSeedKey: 'sample.product.customer_portal',
    name: '1.1.0',
    status: 'PLANNED',
  },
  {
    id: 'c7590140-0004-4000-8000-000000000003',
    productSeedKey: 'sample.product.mobile_app',
    name: '1.0.0',
    status: 'PLANNED',
  },
  {
    id: 'c7590140-0004-4000-8000-000000000004',
    productSeedKey: 'sample.product.internal_management',
    name: '1.0.0',
    status: 'RELEASED',
  },
];

/** 10 Product↔Service + 11 Service↔Component + 2 Product↔Component (matches named wiki list / mermaid; wiki “12” is a count typo). */
export const STARTER_EDGES: StarterEdgeFixture[] = [
  // Product → Service (10)
  {
    relationshipType: 'PRODUCT_SERVICE',
    sourceSeedKey: 'sample.product.customer_portal',
    targetSeedKey: 'sample.service.authentication',
  },
  {
    relationshipType: 'PRODUCT_SERVICE',
    sourceSeedKey: 'sample.product.customer_portal',
    targetSeedKey: 'sample.service.notifications',
  },
  {
    relationshipType: 'PRODUCT_SERVICE',
    sourceSeedKey: 'sample.product.customer_portal',
    targetSeedKey: 'sample.service.payments',
  },
  {
    relationshipType: 'PRODUCT_SERVICE',
    sourceSeedKey: 'sample.product.customer_portal',
    targetSeedKey: 'sample.service.hosting',
  },
  {
    relationshipType: 'PRODUCT_SERVICE',
    sourceSeedKey: 'sample.product.mobile_app',
    targetSeedKey: 'sample.service.authentication',
  },
  {
    relationshipType: 'PRODUCT_SERVICE',
    sourceSeedKey: 'sample.product.mobile_app',
    targetSeedKey: 'sample.service.notifications',
  },
  {
    relationshipType: 'PRODUCT_SERVICE',
    sourceSeedKey: 'sample.product.mobile_app',
    targetSeedKey: 'sample.service.hosting',
  },
  {
    relationshipType: 'PRODUCT_SERVICE',
    sourceSeedKey: 'sample.product.internal_management',
    targetSeedKey: 'sample.service.authentication',
  },
  {
    relationshipType: 'PRODUCT_SERVICE',
    sourceSeedKey: 'sample.product.internal_management',
    targetSeedKey: 'sample.service.reporting',
  },
  {
    relationshipType: 'PRODUCT_SERVICE',
    sourceSeedKey: 'sample.product.internal_management',
    targetSeedKey: 'sample.service.hosting',
  },
  // Service → Component (12)
  {
    relationshipType: 'SERVICE_COMPONENT',
    sourceSeedKey: 'sample.service.authentication',
    targetSeedKey: 'sample.component.authentication_module',
  },
  {
    relationshipType: 'SERVICE_COMPONENT',
    sourceSeedKey: 'sample.service.authentication',
    targetSeedKey: 'sample.component.backend_api',
  },
  {
    relationshipType: 'SERVICE_COMPONENT',
    sourceSeedKey: 'sample.service.authentication',
    targetSeedKey: 'sample.component.postgresql',
  },
  {
    relationshipType: 'SERVICE_COMPONENT',
    sourceSeedKey: 'sample.service.notifications',
    targetSeedKey: 'sample.component.email_worker',
  },
  {
    relationshipType: 'SERVICE_COMPONENT',
    sourceSeedKey: 'sample.service.notifications',
    targetSeedKey: 'sample.component.backend_api',
  },
  {
    relationshipType: 'SERVICE_COMPONENT',
    sourceSeedKey: 'sample.service.reporting',
    targetSeedKey: 'sample.component.reporting_engine',
  },
  {
    relationshipType: 'SERVICE_COMPONENT',
    sourceSeedKey: 'sample.service.reporting',
    targetSeedKey: 'sample.component.postgresql',
  },
  {
    relationshipType: 'SERVICE_COMPONENT',
    sourceSeedKey: 'sample.service.payments',
    targetSeedKey: 'sample.component.payment_integration',
  },
  {
    relationshipType: 'SERVICE_COMPONENT',
    sourceSeedKey: 'sample.service.payments',
    targetSeedKey: 'sample.component.backend_api',
  },
  {
    relationshipType: 'SERVICE_COMPONENT',
    sourceSeedKey: 'sample.service.hosting',
    targetSeedKey: 'sample.component.backend_api',
  },
  {
    relationshipType: 'SERVICE_COMPONENT',
    sourceSeedKey: 'sample.service.hosting',
    targetSeedKey: 'sample.component.postgresql',
  },
  // Direct Product → Component (2)
  {
    relationshipType: 'PRODUCT_COMPONENT',
    sourceSeedKey: 'sample.product.customer_portal',
    targetSeedKey: 'sample.component.web_frontend',
  },
  {
    relationshipType: 'PRODUCT_COMPONENT',
    sourceSeedKey: 'sample.product.mobile_app',
    targetSeedKey: 'sample.component.mobile_frontend',
  },
];
