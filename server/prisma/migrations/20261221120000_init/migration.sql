-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateEnum
CREATE TYPE "BranchType" AS ENUM ('HEAD_OFFICE', 'REGIONAL_OFFICE', 'PLANT', 'WAREHOUSE', 'CAFETERIA_SITE');

-- CreateEnum
CREATE TYPE "LocationType" AS ENUM ('SITE', 'BUILDING', 'FLOOR', 'ROOM', 'ZONE', 'PARKING_BAY', 'DESK');

-- CreateEnum
CREATE TYPE "VendorCategory" AS ENUM ('IT', 'MAINTENANCE', 'CAFETERIA', 'TRANSPORT', 'HOUSEKEEPING', 'OTHER');

-- CreateEnum
CREATE TYPE "StorageProvider" AS ENUM ('LOCAL', 'S3', 'AZURE_BLOB', 'GCS');

-- CreateEnum
CREATE TYPE "AttachmentEntityType" AS ENUM ('EMPLOYEE_DOCUMENT', 'LEAVE_APPLICATION', 'TICKET', 'TICKET_COMMENT', 'GRIEVANCE', 'ASSET', 'MAINTENANCE_REQUEST', 'CONTRACT', 'JOB_OFFER', 'CERTIFICATION', 'ANNOUNCEMENT', 'PAYSLIP', 'REPORT_EXECUTION', 'AI_MESSAGE');

-- CreateEnum
CREATE TYPE "NotificationChannel" AS ENUM ('IN_APP', 'EMAIL', 'SMS', 'PUSH');

-- CreateEnum
CREATE TYPE "NotificationEntityType" AS ENUM ('LEAVE_APPLICATION', 'TICKET', 'SERVICE_REQUEST', 'APPROVAL_REQUEST', 'ANNOUNCEMENT', 'PAYSLIP', 'MAINTENANCE_REQUEST');

-- CreateEnum
CREATE TYPE "NotificationStatus" AS ENUM ('PENDING', 'SENT', 'FAILED', 'READ', 'CANCELLED');

-- CreateEnum
CREATE TYPE "ActorType" AS ENUM ('USER', 'SYSTEM', 'AI_ASSISTANT', 'INTEGRATION');

-- CreateEnum
CREATE TYPE "AuditAction" AS ENUM ('CREATE', 'UPDATE', 'DELETE', 'APPROVE', 'REJECT', 'LOGIN', 'LOGOUT', 'EXPORT', 'VIEW_SENSITIVE', 'ASSIGN', 'ESCALATE', 'AI_ACTION_BLOCKED');

-- CreateEnum
CREATE TYPE "ModuleCode" AS ENUM ('HR', 'ATTENDANCE', 'LEAVE', 'PAYROLL', 'RECRUITMENT', 'PERFORMANCE', 'TRAINING', 'SERVICES', 'CAFETERIA', 'IT', 'ASSETS', 'FACILITIES', 'OPERATIONS', 'AUTH', 'AI', 'REPORTING');

-- CreateEnum
CREATE TYPE "ApprovalSubjectType" AS ENUM ('LEAVE_APPLICATION', 'PAYROLL_RUN', 'JOB_OFFER', 'EMPLOYEE_TRANSFER', 'GRIEVANCE', 'MEETING_ROOM_BOOKING', 'VISITOR_VISIT', 'PARKING_ALLOCATION', 'BONUS', 'OVERTIME');

-- CreateEnum
CREATE TYPE "ApproverType" AS ENUM ('ROLE', 'USER', 'MANAGER_OF_REQUESTER', 'DEPARTMENT_HEAD', 'PERMISSION');

-- CreateEnum
CREATE TYPE "ApprovalStatus" AS ENUM ('PENDING', 'IN_PROGRESS', 'APPROVED', 'REJECTED', 'CANCELLED', 'EXPIRED');

-- CreateEnum
CREATE TYPE "ApprovalDecision" AS ENUM ('APPROVE', 'REJECT', 'REQUEST_CHANGES', 'DELEGATE', 'COMMENT');

-- CreateEnum
CREATE TYPE "DepartmentType" AS ENUM ('FUNCTIONAL', 'OPERATIONAL', 'SUPPORT', 'PROJECT');

-- CreateEnum
CREATE TYPE "JobFamily" AS ENUM ('MANAGEMENT', 'PROFESSIONAL', 'TECHNICAL', 'CLERICAL', 'OPERATIONAL', 'SUPPORT');

-- CreateEnum
CREATE TYPE "EmploymentStatusCategory" AS ENUM ('ACTIVE', 'INACTIVE', 'TERMINAL');

-- CreateEnum
CREATE TYPE "HolidayType" AS ENUM ('PUBLIC', 'COMPANY', 'OPTIONAL', 'RESTRICTED');

-- CreateEnum
CREATE TYPE "Gender" AS ENUM ('MALE', 'FEMALE', 'OTHER', 'UNDISCLOSED');

-- CreateEnum
CREATE TYPE "MaritalStatus" AS ENUM ('SINGLE', 'MARRIED', 'DIVORCED', 'WIDOWED', 'OTHER');

-- CreateEnum
CREATE TYPE "EmployeeCategory" AS ENUM ('OFFICE', 'OPERATIONAL', 'FIELD', 'MANAGEMENT');

-- CreateEnum
CREATE TYPE "AddressType" AS ENUM ('CURRENT', 'PERMANENT', 'MAILING');

-- CreateEnum
CREATE TYPE "PaymentMethod" AS ENUM ('BANK_TRANSFER', 'CASH', 'CHEQUE');

-- CreateEnum
CREATE TYPE "DocumentStatus" AS ENUM ('PENDING', 'VERIFIED', 'REJECTED', 'EXPIRED');

-- CreateEnum
CREATE TYPE "EmploymentChangeType" AS ENUM ('HIRE', 'CONFIRMATION', 'TRANSFER', 'PROMOTION', 'DEMOTION', 'STATUS_CHANGE', 'MANAGER_CHANGE', 'CORRECTION', 'SEPARATION');

-- CreateEnum
CREATE TYPE "ContractType" AS ENUM ('PERMANENT', 'FIXED_TERM', 'PROBATIONARY', 'INTERNSHIP', 'CONSULTANCY', 'DAILY_WAGE');

-- CreateEnum
CREATE TYPE "ContractStatus" AS ENUM ('DRAFT', 'ACTIVE', 'EXPIRED', 'TERMINATED', 'RENEWED');

-- CreateEnum
CREATE TYPE "ProbationOutcome" AS ENUM ('PENDING', 'CONFIRMED', 'EXTENDED', 'TERMINATED');

-- CreateEnum
CREATE TYPE "OnboardingStatus" AS ENUM ('NOT_STARTED', 'IN_PROGRESS', 'BLOCKED', 'COMPLETED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "OnboardingTaskCategory" AS ENUM ('DOCUMENTS', 'IT_ACCOUNTS', 'ASSETS', 'TRAINING', 'PAYROLL', 'FACILITIES', 'ORIENTATION');

-- CreateEnum
CREATE TYPE "TaskStatus" AS ENUM ('PENDING', 'IN_PROGRESS', 'COMPLETED', 'WAIVED');

-- CreateEnum
CREATE TYPE "OffboardingStatus" AS ENUM ('INITIATED', 'IN_PROGRESS', 'CLEARANCE_PENDING', 'COMPLETED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "OffboardingTaskCategory" AS ENUM ('ASSET_RETURN', 'ACCESS_REVOCATION', 'KNOWLEDGE_TRANSFER', 'FINAL_SETTLEMENT', 'EXIT_INTERVIEW', 'DOCUMENTS');

-- CreateEnum
CREATE TYPE "ExitType" AS ENUM ('RESIGNATION', 'TERMINATION', 'RETIREMENT', 'CONTRACT_END', 'ABSCONDING', 'DEATH');

-- CreateEnum
CREATE TYPE "ExitReasonCategory" AS ENUM ('COMPENSATION', 'CAREER_GROWTH', 'MANAGEMENT', 'WORK_LIFE', 'RELOCATION', 'HEALTH', 'OTHER');

-- CreateEnum
CREATE TYPE "ClearanceArea" AS ENUM ('IT', 'HR', 'FINANCE', 'ASSETS', 'FACILITIES', 'SECURITY', 'LIBRARY');

-- CreateEnum
CREATE TYPE "ClearanceStatus" AS ENUM ('PENDING', 'CLEARED', 'WAIVED', 'BLOCKED');

-- CreateEnum
CREATE TYPE "TransferType" AS ENUM ('DEPARTMENTAL', 'BRANCH', 'PROMOTION', 'DEMOTION', 'PROJECT');

-- CreateEnum
CREATE TYPE "TransferStatus" AS ENUM ('DRAFT', 'PENDING_APPROVAL', 'APPROVED', 'REJECTED', 'COMPLETED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "AccountType" AS ENUM ('EMPLOYEE', 'CONTRACTOR', 'SYSTEM_ADMIN', 'SERVICE_ACCOUNT');

-- CreateEnum
CREATE TYPE "PermissionAction" AS ENUM ('CREATE', 'READ', 'UPDATE', 'DELETE', 'APPROVE', 'EXPORT', 'ASSIGN', 'EXECUTE');

-- CreateEnum
CREATE TYPE "ScopeType" AS ENUM ('GLOBAL', 'BRANCH', 'DEPARTMENT', 'LOCATION', 'SELF');

-- CreateTable
CREATE TABLE "core_organization" (
    "id" UUID NOT NULL,
    "legal_name" VARCHAR(200) NOT NULL,
    "display_name" VARCHAR(120) NOT NULL,
    "registration_number" VARCHAR(64),
    "tax_identifier" BYTEA,
    "default_currency" CHAR(3) NOT NULL,
    "timezone" VARCHAR(64) NOT NULL,
    "fiscal_year_start_month" SMALLINT NOT NULL,
    "logo_attachment_id" UUID,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "core_organization_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "core_branch" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "code" VARCHAR(24) NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "branch_type" "BranchType" NOT NULL,
    "address_location_id" UUID,
    "timezone" VARCHAR(64),
    "cost_center_code" VARCHAR(32),
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "core_branch_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "core_location" (
    "id" UUID NOT NULL,
    "code" VARCHAR(32) NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "location_type" "LocationType" NOT NULL,
    "parent_location_id" UUID,
    "branch_id" UUID,
    "floor_number" SMALLINT,
    "capacity" INTEGER,
    "is_bookable" BOOLEAN NOT NULL DEFAULT false,
    "address_line1" VARCHAR(200),
    "address_line2" VARCHAR(200),
    "city" VARCHAR(80),
    "state" VARCHAR(80),
    "postal_code" VARCHAR(20),
    "country" VARCHAR(80),
    "latitude" DECIMAL(9,6),
    "longitude" DECIMAL(9,6),
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "deleted_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "core_location_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "core_vendor" (
    "id" UUID NOT NULL,
    "code" VARCHAR(24) NOT NULL,
    "name" VARCHAR(160) NOT NULL,
    "vendor_category" "VendorCategory" NOT NULL,
    "contact_name" VARCHAR(120),
    "contact_phone" VARCHAR(32),
    "contact_email" VARCHAR(160),
    "tax_identifier" BYTEA,
    "address" VARCHAR(300),
    "contract_expiry_date" DATE,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "core_vendor_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "core_attachment" (
    "id" UUID NOT NULL,
    "storage_provider" "StorageProvider" NOT NULL,
    "storage_key" VARCHAR(512) NOT NULL,
    "original_filename" VARCHAR(255) NOT NULL,
    "mime_type" VARCHAR(127) NOT NULL,
    "size_bytes" BIGINT NOT NULL,
    "checksum_sha256" CHAR(64) NOT NULL,
    "uploaded_by_user_id" UUID,
    "is_confidential" BOOLEAN NOT NULL DEFAULT false,
    "deleted_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "core_attachment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "core_attachment_link" (
    "id" UUID NOT NULL,
    "attachment_id" UUID NOT NULL,
    "entity_type" "AttachmentEntityType" NOT NULL,
    "entity_id" UUID NOT NULL,
    "linked_by_user_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "core_attachment_link_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "core_notification" (
    "id" UUID NOT NULL,
    "recipient_user_id" UUID NOT NULL,
    "channel" "NotificationChannel" NOT NULL,
    "notification_code" VARCHAR(64) NOT NULL,
    "title" VARCHAR(160) NOT NULL,
    "body" TEXT NOT NULL,
    "payload" JSONB,
    "entity_type" "NotificationEntityType",
    "entity_id" UUID,
    "status" "NotificationStatus" NOT NULL DEFAULT 'PENDING',
    "sent_at" TIMESTAMPTZ(6),
    "read_at" TIMESTAMPTZ(6),
    "failure_reason" VARCHAR(300),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "core_notification_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "core_notification_preference" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "notification_code" VARCHAR(64) NOT NULL,
    "channel" "NotificationChannel" NOT NULL,
    "is_enabled" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "core_notification_preference_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "core_audit_log" (
    "id" UUID NOT NULL,
    "occurred_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "actor_user_id" UUID,
    "actor_type" "ActorType" NOT NULL,
    "action" "AuditAction" NOT NULL,
    "entity_type" VARCHAR(64) NOT NULL,
    "entity_id" UUID NOT NULL,
    "module" "ModuleCode" NOT NULL,
    "before_data" JSONB,
    "after_data" JSONB,
    "changed_fields" TEXT[],
    "reason" VARCHAR(500),
    "ip_address" INET,
    "user_agent" VARCHAR(300),
    "request_id" UUID,
    "ai_execution_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "core_audit_log_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "core_approval_workflow" (
    "id" UUID NOT NULL,
    "code" VARCHAR(64) NOT NULL,
    "name" VARCHAR(160) NOT NULL,
    "module" "ModuleCode" NOT NULL,
    "subject_type" "ApprovalSubjectType" NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "description" VARCHAR(500),
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "core_approval_workflow_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "core_approval_workflow_step" (
    "id" UUID NOT NULL,
    "workflow_id" UUID NOT NULL,
    "sequence" SMALLINT NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "approver_type" "ApproverType" NOT NULL,
    "role_id" UUID,
    "user_id" UUID,
    "permission_code" VARCHAR(96),
    "min_approvals" SMALLINT NOT NULL DEFAULT 1,
    "is_optional" BOOLEAN NOT NULL DEFAULT false,
    "sla_hours" INTEGER,
    "can_delegate" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "core_approval_workflow_step_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "core_approval_request" (
    "id" UUID NOT NULL,
    "workflow_id" UUID NOT NULL,
    "subject_type" "ApprovalSubjectType" NOT NULL,
    "subject_id" UUID NOT NULL,
    "requested_by_user_id" UUID NOT NULL,
    "status" "ApprovalStatus" NOT NULL DEFAULT 'PENDING',
    "current_step_sequence" SMALLINT,
    "submitted_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "due_at" TIMESTAMPTZ(6),
    "completed_at" TIMESTAMPTZ(6),
    "summary" VARCHAR(500),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "core_approval_request_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "core_approval_action" (
    "id" UUID NOT NULL,
    "approval_request_id" UUID NOT NULL,
    "step_id" UUID NOT NULL,
    "actor_user_id" UUID NOT NULL,
    "decision" "ApprovalDecision" NOT NULL,
    "comment" TEXT,
    "delegated_to_user_id" UUID,
    "acted_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "core_approval_action_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "core_approval_delegation" (
    "id" UUID NOT NULL,
    "from_user_id" UUID NOT NULL,
    "to_user_id" UUID NOT NULL,
    "module" "ModuleCode",
    "starts_at" TIMESTAMPTZ(6) NOT NULL,
    "ends_at" TIMESTAMPTZ(6) NOT NULL,
    "reason" VARCHAR(300) NOT NULL,
    "created_by_user_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "core_approval_delegation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "org_department" (
    "id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "parent_department_id" UUID,
    "code" VARCHAR(32) NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "department_type" "DepartmentType" NOT NULL,
    "head_employee_id" UUID,
    "cost_center_code" VARCHAR(32),
    "description" VARCHAR(500),
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "deleted_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "org_department_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "org_designation" (
    "id" UUID NOT NULL,
    "code" VARCHAR(32) NOT NULL,
    "title" VARCHAR(120) NOT NULL,
    "grade_level" SMALLINT NOT NULL,
    "job_family" "JobFamily" NOT NULL,
    "is_managerial" BOOLEAN NOT NULL DEFAULT false,
    "description" VARCHAR(500),
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "org_designation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "org_position" (
    "id" UUID NOT NULL,
    "department_id" UUID NOT NULL,
    "designation_id" UUID NOT NULL,
    "reports_to_position_id" UUID,
    "code" VARCHAR(32) NOT NULL,
    "title_override" VARCHAR(120),
    "headcount" SMALLINT NOT NULL DEFAULT 1,
    "is_approved" BOOLEAN NOT NULL DEFAULT false,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "org_position_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "org_employment_type" (
    "id" UUID NOT NULL,
    "code" VARCHAR(24) NOT NULL,
    "name" VARCHAR(80) NOT NULL,
    "is_contractor" BOOLEAN NOT NULL DEFAULT false,
    "is_payroll_eligible" BOOLEAN NOT NULL DEFAULT true,
    "requires_end_date" BOOLEAN NOT NULL DEFAULT false,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "org_employment_type_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "org_employment_status" (
    "id" UUID NOT NULL,
    "code" VARCHAR(24) NOT NULL,
    "name" VARCHAR(80) NOT NULL,
    "status_category" "EmploymentStatusCategory" NOT NULL,
    "is_terminal" BOOLEAN NOT NULL DEFAULT false,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "org_employment_status_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "org_holiday" (
    "id" UUID NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "holiday_date" DATE NOT NULL,
    "holiday_type" "HolidayType" NOT NULL,
    "branch_id" UUID,
    "is_recurring_annually" BOOLEAN NOT NULL DEFAULT false,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "org_holiday_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "hr_employee" (
    "id" UUID NOT NULL,
    "employee_number" VARCHAR(32) NOT NULL,
    "first_name" VARCHAR(80) NOT NULL,
    "middle_name" VARCHAR(80),
    "last_name" VARCHAR(80) NOT NULL,
    "preferred_name" VARCHAR(80),
    "date_of_birth" DATE NOT NULL,
    "gender" "Gender" NOT NULL,
    "marital_status" "MaritalStatus",
    "nationality" VARCHAR(80),
    "personal_email" VARCHAR(160),
    "work_email" VARCHAR(160),
    "personal_phone" VARCHAR(32),
    "work_phone" VARCHAR(32),
    "photo_attachment_id" UUID,
    "branch_id" UUID NOT NULL,
    "department_id" UUID NOT NULL,
    "position_id" UUID NOT NULL,
    "employment_type_id" UUID NOT NULL,
    "employment_status_id" UUID NOT NULL,
    "manager_employee_id" UUID,
    "user_id" UUID,
    "hire_date" DATE NOT NULL,
    "confirmation_date" DATE,
    "termination_date" DATE,
    "termination_reason" VARCHAR(300),
    "employee_category" "EmployeeCategory" NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "deleted_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "hr_employee_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "hr_employee_address" (
    "id" UUID NOT NULL,
    "employee_id" UUID NOT NULL,
    "address_type" "AddressType" NOT NULL,
    "address_line1" VARCHAR(200) NOT NULL,
    "address_line2" VARCHAR(200),
    "city" VARCHAR(80) NOT NULL,
    "state" VARCHAR(80),
    "postal_code" VARCHAR(20),
    "country" VARCHAR(80) NOT NULL,
    "is_primary" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "hr_employee_address_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "hr_employee_emergency_contact" (
    "id" UUID NOT NULL,
    "employee_id" UUID NOT NULL,
    "full_name" VARCHAR(120) NOT NULL,
    "relationship" VARCHAR(60) NOT NULL,
    "phone" VARCHAR(32) NOT NULL,
    "alternate_phone" VARCHAR(32),
    "email" VARCHAR(160),
    "is_primary" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "hr_employee_emergency_contact_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "hr_employee_payroll_profile" (
    "id" UUID NOT NULL,
    "employee_id" UUID NOT NULL,
    "payment_method" "PaymentMethod" NOT NULL,
    "bank_name" VARCHAR(120),
    "bank_branch" VARCHAR(120),
    "account_title" VARCHAR(120),
    "account_number_encrypted" BYTEA,
    "iban_encrypted" BYTEA,
    "tax_identifier_encrypted" BYTEA,
    "social_security_number_encrypted" BYTEA,
    "tax_regime_id" UUID,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "hr_employee_payroll_profile_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "hr_document_type" (
    "id" UUID NOT NULL,
    "code" VARCHAR(32) NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "requires_expiry" BOOLEAN NOT NULL DEFAULT false,
    "is_mandatory" BOOLEAN NOT NULL DEFAULT false,
    "is_confidential" BOOLEAN NOT NULL DEFAULT false,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "hr_document_type_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "hr_employee_document" (
    "id" UUID NOT NULL,
    "employee_id" UUID NOT NULL,
    "document_type_id" UUID NOT NULL,
    "attachment_id" UUID NOT NULL,
    "document_number" VARCHAR(64),
    "issue_date" DATE,
    "expiry_date" DATE,
    "status" "DocumentStatus" NOT NULL DEFAULT 'PENDING',
    "verified_by_user_id" UUID,
    "verified_at" TIMESTAMPTZ(6),
    "rejection_reason" VARCHAR(300),
    "is_confidential" BOOLEAN NOT NULL DEFAULT false,
    "deleted_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "hr_employee_document_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "hr_employment_history" (
    "id" UUID NOT NULL,
    "employee_id" UUID NOT NULL,
    "effective_from" DATE NOT NULL,
    "effective_to" DATE,
    "branch_id" UUID NOT NULL,
    "department_id" UUID NOT NULL,
    "position_id" UUID NOT NULL,
    "employment_type_id" UUID NOT NULL,
    "employment_status_id" UUID NOT NULL,
    "manager_employee_id" UUID,
    "change_type" "EmploymentChangeType" NOT NULL,
    "change_reason" VARCHAR(300),
    "approved_by_user_id" UUID,
    "source_transfer_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "hr_employment_history_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "hr_contract" (
    "id" UUID NOT NULL,
    "employee_id" UUID NOT NULL,
    "contract_number" VARCHAR(32) NOT NULL,
    "contract_type" "ContractType" NOT NULL,
    "start_date" DATE NOT NULL,
    "end_date" DATE,
    "probation_end_date" DATE,
    "notice_period_days" SMALLINT,
    "status" "ContractStatus" NOT NULL DEFAULT 'DRAFT',
    "signed_at" TIMESTAMPTZ(6),
    "terminated_at" TIMESTAMPTZ(6),
    "termination_reason" VARCHAR(300),
    "document_attachment_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "hr_contract_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "hr_probation_record" (
    "id" UUID NOT NULL,
    "employee_id" UUID NOT NULL,
    "contract_id" UUID NOT NULL,
    "start_date" DATE NOT NULL,
    "scheduled_end_date" DATE NOT NULL,
    "extended_end_date" DATE,
    "outcome" "ProbationOutcome" NOT NULL DEFAULT 'PENDING',
    "evaluated_by_employee_id" UUID,
    "evaluated_at" TIMESTAMPTZ(6),
    "notes" VARCHAR(500),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "hr_probation_record_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "hr_onboarding_case" (
    "id" UUID NOT NULL,
    "employee_id" UUID NOT NULL,
    "owner_user_id" UUID,
    "status" "OnboardingStatus" NOT NULL DEFAULT 'NOT_STARTED',
    "started_at" TIMESTAMPTZ(6),
    "completed_at" TIMESTAMPTZ(6),
    "notes" VARCHAR(500),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "hr_onboarding_case_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "hr_onboarding_task" (
    "id" UUID NOT NULL,
    "onboarding_case_id" UUID NOT NULL,
    "title" VARCHAR(160) NOT NULL,
    "category" "OnboardingTaskCategory" NOT NULL,
    "assignee_user_id" UUID,
    "assignee_department_id" UUID,
    "due_date" DATE,
    "status" "TaskStatus" NOT NULL DEFAULT 'PENDING',
    "completed_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "hr_onboarding_task_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "hr_offboarding_case" (
    "id" UUID NOT NULL,
    "employee_id" UUID NOT NULL,
    "exit_type" "ExitType" NOT NULL,
    "resignation_date" DATE,
    "last_working_day" DATE NOT NULL,
    "status" "OffboardingStatus" NOT NULL DEFAULT 'INITIATED',
    "approval_request_id" UUID,
    "reason" VARCHAR(500),
    "completed_at" TIMESTAMPTZ(6),
    "notes" VARCHAR(500),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "hr_offboarding_case_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "hr_offboarding_task" (
    "id" UUID NOT NULL,
    "offboarding_case_id" UUID NOT NULL,
    "title" VARCHAR(160) NOT NULL,
    "category" "OffboardingTaskCategory" NOT NULL,
    "assignee_user_id" UUID,
    "due_date" DATE,
    "status" "TaskStatus" NOT NULL DEFAULT 'PENDING',
    "completed_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "hr_offboarding_task_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "hr_exit_interview" (
    "id" UUID NOT NULL,
    "offboarding_case_id" UUID NOT NULL,
    "conducted_by_employee_id" UUID,
    "conducted_at" TIMESTAMPTZ(6),
    "primary_reason" "ExitReasonCategory" NOT NULL,
    "feedback" TEXT,
    "would_recommend" BOOLEAN,
    "would_rehire" BOOLEAN,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "hr_exit_interview_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "hr_exit_clearance_item" (
    "id" UUID NOT NULL,
    "offboarding_case_id" UUID NOT NULL,
    "clearance_area" "ClearanceArea" NOT NULL,
    "owner_user_id" UUID,
    "status" "ClearanceStatus" NOT NULL DEFAULT 'PENDING',
    "cleared_at" TIMESTAMPTZ(6),
    "notes" VARCHAR(300),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "hr_exit_clearance_item_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "hr_employee_transfer" (
    "id" UUID NOT NULL,
    "employee_id" UUID NOT NULL,
    "from_department_id" UUID NOT NULL,
    "to_department_id" UUID NOT NULL,
    "from_position_id" UUID NOT NULL,
    "to_position_id" UUID NOT NULL,
    "from_branch_id" UUID NOT NULL,
    "to_branch_id" UUID NOT NULL,
    "effective_date" DATE NOT NULL,
    "transfer_type" "TransferType" NOT NULL,
    "reason" VARCHAR(500),
    "status" "TransferStatus" NOT NULL DEFAULT 'DRAFT',
    "approval_request_id" UUID,
    "requested_by_user_id" UUID NOT NULL,
    "approved_by_user_id" UUID,
    "approved_at" TIMESTAMPTZ(6),
    "completed_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "hr_employee_transfer_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "auth_user" (
    "id" UUID NOT NULL,
    "email" VARCHAR(160) NOT NULL,
    "username" VARCHAR(64) NOT NULL,
    "password_hash" VARCHAR(255) NOT NULL,
    "password_changed_at" TIMESTAMPTZ(6),
    "must_change_password" BOOLEAN NOT NULL DEFAULT false,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "is_locked" BOOLEAN NOT NULL DEFAULT false,
    "failed_login_count" SMALLINT NOT NULL DEFAULT 0,
    "locked_until" TIMESTAMPTZ(6),
    "last_login_at" TIMESTAMPTZ(6),
    "mfa_enabled" BOOLEAN NOT NULL DEFAULT false,
    "mfa_secret_encrypted" BYTEA,
    "account_type" "AccountType" NOT NULL,
    "deleted_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "auth_user_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "auth_role" (
    "id" UUID NOT NULL,
    "code" VARCHAR(48) NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "description" VARCHAR(300),
    "is_system" BOOLEAN NOT NULL DEFAULT false,
    "priority" SMALLINT NOT NULL DEFAULT 100,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "auth_role_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "auth_permission" (
    "id" UUID NOT NULL,
    "code" VARCHAR(96) NOT NULL,
    "module" "ModuleCode" NOT NULL,
    "resource" VARCHAR(64) NOT NULL,
    "action" "PermissionAction" NOT NULL,
    "description" VARCHAR(300),
    "is_sensitive" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "auth_permission_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "auth_role_permission" (
    "id" UUID NOT NULL,
    "role_id" UUID NOT NULL,
    "permission_id" UUID NOT NULL,
    "granted_by_user_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "auth_role_permission_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "auth_user_role_assignment" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "role_id" UUID NOT NULL,
    "scope_type" "ScopeType" NOT NULL,
    "branch_id" UUID,
    "department_id" UUID,
    "location_id" UUID,
    "effective_from" TIMESTAMPTZ(6) NOT NULL,
    "effective_to" TIMESTAMPTZ(6),
    "assigned_by_user_id" UUID,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "auth_user_role_assignment_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "core_organization_registration_number_key" ON "core_organization"("registration_number");

-- CreateIndex
CREATE INDEX "core_organization_is_active_idx" ON "core_organization"("is_active");

-- CreateIndex
CREATE INDEX "core_organization_logo_attachment_id_idx" ON "core_organization"("logo_attachment_id");

-- CreateIndex
CREATE UNIQUE INDEX "core_branch_code_key" ON "core_branch"("code");

-- CreateIndex
CREATE INDEX "core_branch_organization_id_idx" ON "core_branch"("organization_id");

-- CreateIndex
CREATE INDEX "core_branch_address_location_id_idx" ON "core_branch"("address_location_id");

-- CreateIndex
CREATE UNIQUE INDEX "core_location_code_key" ON "core_location"("code");

-- CreateIndex
CREATE INDEX "core_location_parent_location_id_idx" ON "core_location"("parent_location_id");

-- CreateIndex
CREATE INDEX "core_location_branch_id_location_type_idx" ON "core_location"("branch_id", "location_type");

-- CreateIndex
CREATE INDEX "core_location_location_type_idx" ON "core_location"("location_type");

-- CreateIndex
CREATE UNIQUE INDEX "core_vendor_code_key" ON "core_vendor"("code");

-- CreateIndex
CREATE INDEX "core_vendor_vendor_category_idx" ON "core_vendor"("vendor_category");

-- CreateIndex
CREATE UNIQUE INDEX "core_attachment_storage_key_key" ON "core_attachment"("storage_key");

-- CreateIndex
CREATE INDEX "core_attachment_checksum_sha256_idx" ON "core_attachment"("checksum_sha256");

-- CreateIndex
CREATE INDEX "core_attachment_uploaded_by_user_id_idx" ON "core_attachment"("uploaded_by_user_id");

-- CreateIndex
CREATE INDEX "core_attachment_link_entity_type_entity_id_idx" ON "core_attachment_link"("entity_type", "entity_id");

-- CreateIndex
CREATE INDEX "core_attachment_link_linked_by_user_id_idx" ON "core_attachment_link"("linked_by_user_id");

-- CreateIndex
CREATE UNIQUE INDEX "core_attachment_link_attachment_id_entity_type_entity_id_key" ON "core_attachment_link"("attachment_id", "entity_type", "entity_id");

-- CreateIndex
CREATE INDEX "core_notification_recipient_user_id_status_created_at_idx" ON "core_notification"("recipient_user_id", "status", "created_at" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "core_notification_preference_user_id_notification_code_chan_key" ON "core_notification_preference"("user_id", "notification_code", "channel");

-- CreateIndex
CREATE INDEX "core_audit_log_entity_type_entity_id_occurred_at_idx" ON "core_audit_log"("entity_type", "entity_id", "occurred_at" DESC);

-- CreateIndex
CREATE INDEX "core_audit_log_actor_user_id_occurred_at_idx" ON "core_audit_log"("actor_user_id", "occurred_at" DESC);

-- CreateIndex
CREATE INDEX "core_audit_log_module_occurred_at_idx" ON "core_audit_log"("module", "occurred_at" DESC);

-- CreateIndex
CREATE INDEX "core_approval_workflow_module_subject_type_idx" ON "core_approval_workflow"("module", "subject_type");

-- CreateIndex
CREATE UNIQUE INDEX "core_approval_workflow_code_version_key" ON "core_approval_workflow"("code", "version");

-- CreateIndex
CREATE INDEX "core_approval_workflow_step_role_id_idx" ON "core_approval_workflow_step"("role_id");

-- CreateIndex
CREATE INDEX "core_approval_workflow_step_user_id_idx" ON "core_approval_workflow_step"("user_id");

-- CreateIndex
CREATE UNIQUE INDEX "core_approval_workflow_step_workflow_id_sequence_key" ON "core_approval_workflow_step"("workflow_id", "sequence");

-- CreateIndex
CREATE INDEX "core_approval_request_status_due_at_idx" ON "core_approval_request"("status", "due_at");

-- CreateIndex
CREATE INDEX "core_approval_request_subject_type_subject_id_idx" ON "core_approval_request"("subject_type", "subject_id");

-- CreateIndex
CREATE INDEX "core_approval_request_workflow_id_idx" ON "core_approval_request"("workflow_id");

-- CreateIndex
CREATE INDEX "core_approval_request_requested_by_user_id_idx" ON "core_approval_request"("requested_by_user_id");

-- CreateIndex
CREATE INDEX "core_approval_action_approval_request_id_acted_at_idx" ON "core_approval_action"("approval_request_id", "acted_at");

-- CreateIndex
CREATE INDEX "core_approval_action_actor_user_id_acted_at_idx" ON "core_approval_action"("actor_user_id", "acted_at" DESC);

-- CreateIndex
CREATE INDEX "core_approval_action_step_id_idx" ON "core_approval_action"("step_id");

-- CreateIndex
CREATE INDEX "core_approval_action_delegated_to_user_id_idx" ON "core_approval_action"("delegated_to_user_id");

-- CreateIndex
CREATE INDEX "core_approval_delegation_from_user_id_starts_at_ends_at_idx" ON "core_approval_delegation"("from_user_id", "starts_at", "ends_at");

-- CreateIndex
CREATE INDEX "core_approval_delegation_to_user_id_idx" ON "core_approval_delegation"("to_user_id");

-- CreateIndex
CREATE INDEX "core_approval_delegation_created_by_user_id_idx" ON "core_approval_delegation"("created_by_user_id");

-- CreateIndex
CREATE UNIQUE INDEX "org_department_code_key" ON "org_department"("code");

-- CreateIndex
CREATE INDEX "org_department_parent_department_id_idx" ON "org_department"("parent_department_id");

-- CreateIndex
CREATE INDEX "org_department_branch_id_idx" ON "org_department"("branch_id");

-- CreateIndex
CREATE INDEX "org_department_head_employee_id_idx" ON "org_department"("head_employee_id");

-- CreateIndex
CREATE UNIQUE INDEX "org_designation_code_key" ON "org_designation"("code");

-- CreateIndex
CREATE INDEX "org_designation_grade_level_idx" ON "org_designation"("grade_level");

-- CreateIndex
CREATE INDEX "org_designation_job_family_idx" ON "org_designation"("job_family");

-- CreateIndex
CREATE UNIQUE INDEX "org_position_code_key" ON "org_position"("code");

-- CreateIndex
CREATE INDEX "org_position_department_id_idx" ON "org_position"("department_id");

-- CreateIndex
CREATE INDEX "org_position_designation_id_idx" ON "org_position"("designation_id");

-- CreateIndex
CREATE INDEX "org_position_reports_to_position_id_idx" ON "org_position"("reports_to_position_id");

-- CreateIndex
CREATE UNIQUE INDEX "org_employment_type_code_key" ON "org_employment_type"("code");

-- CreateIndex
CREATE INDEX "org_employment_type_is_active_idx" ON "org_employment_type"("is_active");

-- CreateIndex
CREATE UNIQUE INDEX "org_employment_status_code_key" ON "org_employment_status"("code");

-- CreateIndex
CREATE INDEX "org_employment_status_status_category_idx" ON "org_employment_status"("status_category");

-- CreateIndex
CREATE INDEX "org_holiday_holiday_date_idx" ON "org_holiday"("holiday_date");

-- CreateIndex
CREATE INDEX "org_holiday_branch_id_idx" ON "org_holiday"("branch_id");

-- CreateIndex
CREATE UNIQUE INDEX "hr_employee_employee_number_key" ON "hr_employee"("employee_number");

-- CreateIndex
CREATE INDEX "hr_employee_department_id_idx" ON "hr_employee"("department_id");

-- CreateIndex
CREATE INDEX "hr_employee_position_id_idx" ON "hr_employee"("position_id");

-- CreateIndex
CREATE INDEX "hr_employee_manager_employee_id_idx" ON "hr_employee"("manager_employee_id");

-- CreateIndex
CREATE INDEX "hr_employee_employment_status_id_idx" ON "hr_employee"("employment_status_id");

-- CreateIndex
CREATE INDEX "hr_employee_branch_id_idx" ON "hr_employee"("branch_id");

-- CreateIndex
CREATE INDEX "hr_employee_last_name_first_name_idx" ON "hr_employee"("last_name", "first_name");

-- CreateIndex
CREATE INDEX "hr_employee_user_id_idx" ON "hr_employee"("user_id");

-- CreateIndex
CREATE INDEX "hr_employee_photo_attachment_id_idx" ON "hr_employee"("photo_attachment_id");

-- CreateIndex
CREATE INDEX "hr_employee_employment_type_id_idx" ON "hr_employee"("employment_type_id");

-- CreateIndex
CREATE UNIQUE INDEX "hr_employee_address_employee_id_address_type_key" ON "hr_employee_address"("employee_id", "address_type");

-- CreateIndex
CREATE UNIQUE INDEX "hr_employee_emergency_contact_employee_id_phone_key" ON "hr_employee_emergency_contact"("employee_id", "phone");

-- CreateIndex
CREATE UNIQUE INDEX "hr_employee_payroll_profile_employee_id_key" ON "hr_employee_payroll_profile"("employee_id");

-- CreateIndex
CREATE UNIQUE INDEX "hr_document_type_code_key" ON "hr_document_type"("code");

-- CreateIndex
CREATE INDEX "hr_employee_document_employee_id_document_type_id_idx" ON "hr_employee_document"("employee_id", "document_type_id");

-- CreateIndex
CREATE INDEX "hr_employee_document_document_type_id_idx" ON "hr_employee_document"("document_type_id");

-- CreateIndex
CREATE INDEX "hr_employee_document_attachment_id_idx" ON "hr_employee_document"("attachment_id");

-- CreateIndex
CREATE INDEX "hr_employee_document_verified_by_user_id_idx" ON "hr_employee_document"("verified_by_user_id");

-- CreateIndex
CREATE INDEX "hr_employment_history_employee_id_effective_from_idx" ON "hr_employment_history"("employee_id", "effective_from" DESC);

-- CreateIndex
CREATE INDEX "hr_employment_history_branch_id_idx" ON "hr_employment_history"("branch_id");

-- CreateIndex
CREATE INDEX "hr_employment_history_department_id_idx" ON "hr_employment_history"("department_id");

-- CreateIndex
CREATE INDEX "hr_employment_history_position_id_idx" ON "hr_employment_history"("position_id");

-- CreateIndex
CREATE INDEX "hr_employment_history_employment_type_id_idx" ON "hr_employment_history"("employment_type_id");

-- CreateIndex
CREATE INDEX "hr_employment_history_employment_status_id_idx" ON "hr_employment_history"("employment_status_id");

-- CreateIndex
CREATE INDEX "hr_employment_history_manager_employee_id_idx" ON "hr_employment_history"("manager_employee_id");

-- CreateIndex
CREATE INDEX "hr_employment_history_approved_by_user_id_idx" ON "hr_employment_history"("approved_by_user_id");

-- CreateIndex
CREATE INDEX "hr_employment_history_source_transfer_id_idx" ON "hr_employment_history"("source_transfer_id");

-- CreateIndex
CREATE UNIQUE INDEX "hr_employment_history_employee_id_effective_from_key" ON "hr_employment_history"("employee_id", "effective_from");

-- CreateIndex
CREATE UNIQUE INDEX "hr_contract_contract_number_key" ON "hr_contract"("contract_number");

-- CreateIndex
CREATE INDEX "hr_contract_employee_id_start_date_idx" ON "hr_contract"("employee_id", "start_date" DESC);

-- CreateIndex
CREATE INDEX "hr_contract_status_end_date_idx" ON "hr_contract"("status", "end_date");

-- CreateIndex
CREATE INDEX "hr_contract_document_attachment_id_idx" ON "hr_contract"("document_attachment_id");

-- CreateIndex
CREATE INDEX "hr_probation_record_outcome_scheduled_end_date_idx" ON "hr_probation_record"("outcome", "scheduled_end_date");

-- CreateIndex
CREATE INDEX "hr_probation_record_contract_id_idx" ON "hr_probation_record"("contract_id");

-- CreateIndex
CREATE INDEX "hr_probation_record_evaluated_by_employee_id_idx" ON "hr_probation_record"("evaluated_by_employee_id");

-- CreateIndex
CREATE UNIQUE INDEX "hr_probation_record_employee_id_start_date_key" ON "hr_probation_record"("employee_id", "start_date");

-- CreateIndex
CREATE UNIQUE INDEX "hr_onboarding_case_employee_id_key" ON "hr_onboarding_case"("employee_id");

-- CreateIndex
CREATE INDEX "hr_onboarding_case_status_idx" ON "hr_onboarding_case"("status");

-- CreateIndex
CREATE INDEX "hr_onboarding_case_owner_user_id_idx" ON "hr_onboarding_case"("owner_user_id");

-- CreateIndex
CREATE INDEX "hr_onboarding_task_onboarding_case_id_status_idx" ON "hr_onboarding_task"("onboarding_case_id", "status");

-- CreateIndex
CREATE INDEX "hr_onboarding_task_assignee_user_id_status_idx" ON "hr_onboarding_task"("assignee_user_id", "status");

-- CreateIndex
CREATE INDEX "hr_onboarding_task_assignee_department_id_idx" ON "hr_onboarding_task"("assignee_department_id");

-- CreateIndex
CREATE UNIQUE INDEX "hr_offboarding_case_employee_id_key" ON "hr_offboarding_case"("employee_id");

-- CreateIndex
CREATE INDEX "hr_offboarding_case_status_last_working_day_idx" ON "hr_offboarding_case"("status", "last_working_day");

-- CreateIndex
CREATE INDEX "hr_offboarding_case_approval_request_id_idx" ON "hr_offboarding_case"("approval_request_id");

-- CreateIndex
CREATE INDEX "hr_offboarding_task_offboarding_case_id_status_idx" ON "hr_offboarding_task"("offboarding_case_id", "status");

-- CreateIndex
CREATE INDEX "hr_offboarding_task_assignee_user_id_idx" ON "hr_offboarding_task"("assignee_user_id");

-- CreateIndex
CREATE UNIQUE INDEX "hr_exit_interview_offboarding_case_id_key" ON "hr_exit_interview"("offboarding_case_id");

-- CreateIndex
CREATE INDEX "hr_exit_interview_conducted_by_employee_id_idx" ON "hr_exit_interview"("conducted_by_employee_id");

-- CreateIndex
CREATE INDEX "hr_exit_clearance_item_owner_user_id_idx" ON "hr_exit_clearance_item"("owner_user_id");

-- CreateIndex
CREATE UNIQUE INDEX "hr_exit_clearance_item_offboarding_case_id_clearance_area_key" ON "hr_exit_clearance_item"("offboarding_case_id", "clearance_area");

-- CreateIndex
CREATE INDEX "hr_employee_transfer_employee_id_effective_date_idx" ON "hr_employee_transfer"("employee_id", "effective_date" DESC);

-- CreateIndex
CREATE INDEX "hr_employee_transfer_status_idx" ON "hr_employee_transfer"("status");

-- CreateIndex
CREATE INDEX "hr_employee_transfer_from_department_id_idx" ON "hr_employee_transfer"("from_department_id");

-- CreateIndex
CREATE INDEX "hr_employee_transfer_to_department_id_idx" ON "hr_employee_transfer"("to_department_id");

-- CreateIndex
CREATE INDEX "hr_employee_transfer_from_position_id_idx" ON "hr_employee_transfer"("from_position_id");

-- CreateIndex
CREATE INDEX "hr_employee_transfer_to_position_id_idx" ON "hr_employee_transfer"("to_position_id");

-- CreateIndex
CREATE INDEX "hr_employee_transfer_from_branch_id_idx" ON "hr_employee_transfer"("from_branch_id");

-- CreateIndex
CREATE INDEX "hr_employee_transfer_to_branch_id_idx" ON "hr_employee_transfer"("to_branch_id");

-- CreateIndex
CREATE INDEX "hr_employee_transfer_approval_request_id_idx" ON "hr_employee_transfer"("approval_request_id");

-- CreateIndex
CREATE INDEX "hr_employee_transfer_requested_by_user_id_idx" ON "hr_employee_transfer"("requested_by_user_id");

-- CreateIndex
CREATE INDEX "hr_employee_transfer_approved_by_user_id_idx" ON "hr_employee_transfer"("approved_by_user_id");

-- CreateIndex
CREATE INDEX "auth_user_is_active_last_login_at_idx" ON "auth_user"("is_active", "last_login_at" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "auth_role_code_key" ON "auth_role"("code");

-- CreateIndex
CREATE INDEX "auth_role_is_active_idx" ON "auth_role"("is_active");

-- CreateIndex
CREATE UNIQUE INDEX "auth_permission_code_key" ON "auth_permission"("code");

-- CreateIndex
CREATE INDEX "auth_permission_module_idx" ON "auth_permission"("module");

-- CreateIndex
CREATE INDEX "auth_permission_resource_idx" ON "auth_permission"("resource");

-- CreateIndex
CREATE INDEX "auth_role_permission_permission_id_idx" ON "auth_role_permission"("permission_id");

-- CreateIndex
CREATE INDEX "auth_role_permission_granted_by_user_id_idx" ON "auth_role_permission"("granted_by_user_id");

-- CreateIndex
CREATE UNIQUE INDEX "auth_role_permission_role_id_permission_id_key" ON "auth_role_permission"("role_id", "permission_id");

-- CreateIndex
CREATE INDEX "auth_user_role_assignment_user_id_is_active_idx" ON "auth_user_role_assignment"("user_id", "is_active");

-- CreateIndex
CREATE INDEX "auth_user_role_assignment_role_id_idx" ON "auth_user_role_assignment"("role_id");

-- CreateIndex
CREATE INDEX "auth_user_role_assignment_department_id_idx" ON "auth_user_role_assignment"("department_id");

-- CreateIndex
CREATE INDEX "auth_user_role_assignment_branch_id_idx" ON "auth_user_role_assignment"("branch_id");

-- CreateIndex
CREATE INDEX "auth_user_role_assignment_assigned_by_user_id_idx" ON "auth_user_role_assignment"("assigned_by_user_id");

-- CreateIndex
CREATE INDEX "auth_user_role_assignment_location_id_idx" ON "auth_user_role_assignment"("location_id");

-- AddForeignKey
ALTER TABLE "core_organization" ADD CONSTRAINT "core_organization_logo_attachment_id_fkey" FOREIGN KEY ("logo_attachment_id") REFERENCES "core_attachment"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "core_branch" ADD CONSTRAINT "core_branch_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "core_organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "core_branch" ADD CONSTRAINT "core_branch_address_location_id_fkey" FOREIGN KEY ("address_location_id") REFERENCES "core_location"("id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "core_location" ADD CONSTRAINT "core_location_parent_location_id_fkey" FOREIGN KEY ("parent_location_id") REFERENCES "core_location"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "core_location" ADD CONSTRAINT "core_location_branch_id_fkey" FOREIGN KEY ("branch_id") REFERENCES "core_branch"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "core_attachment" ADD CONSTRAINT "core_attachment_uploaded_by_user_id_fkey" FOREIGN KEY ("uploaded_by_user_id") REFERENCES "auth_user"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "core_attachment_link" ADD CONSTRAINT "core_attachment_link_attachment_id_fkey" FOREIGN KEY ("attachment_id") REFERENCES "core_attachment"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "core_attachment_link" ADD CONSTRAINT "core_attachment_link_linked_by_user_id_fkey" FOREIGN KEY ("linked_by_user_id") REFERENCES "auth_user"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "core_notification" ADD CONSTRAINT "core_notification_recipient_user_id_fkey" FOREIGN KEY ("recipient_user_id") REFERENCES "auth_user"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "core_notification_preference" ADD CONSTRAINT "core_notification_preference_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth_user"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "core_audit_log" ADD CONSTRAINT "core_audit_log_actor_user_id_fkey" FOREIGN KEY ("actor_user_id") REFERENCES "auth_user"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "core_approval_workflow_step" ADD CONSTRAINT "core_approval_workflow_step_workflow_id_fkey" FOREIGN KEY ("workflow_id") REFERENCES "core_approval_workflow"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "core_approval_workflow_step" ADD CONSTRAINT "core_approval_workflow_step_role_id_fkey" FOREIGN KEY ("role_id") REFERENCES "auth_role"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "core_approval_workflow_step" ADD CONSTRAINT "core_approval_workflow_step_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth_user"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "core_approval_request" ADD CONSTRAINT "core_approval_request_workflow_id_fkey" FOREIGN KEY ("workflow_id") REFERENCES "core_approval_workflow"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "core_approval_request" ADD CONSTRAINT "core_approval_request_requested_by_user_id_fkey" FOREIGN KEY ("requested_by_user_id") REFERENCES "auth_user"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "core_approval_action" ADD CONSTRAINT "core_approval_action_approval_request_id_fkey" FOREIGN KEY ("approval_request_id") REFERENCES "core_approval_request"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "core_approval_action" ADD CONSTRAINT "core_approval_action_step_id_fkey" FOREIGN KEY ("step_id") REFERENCES "core_approval_workflow_step"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "core_approval_action" ADD CONSTRAINT "core_approval_action_actor_user_id_fkey" FOREIGN KEY ("actor_user_id") REFERENCES "auth_user"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "core_approval_action" ADD CONSTRAINT "core_approval_action_delegated_to_user_id_fkey" FOREIGN KEY ("delegated_to_user_id") REFERENCES "auth_user"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "core_approval_delegation" ADD CONSTRAINT "core_approval_delegation_from_user_id_fkey" FOREIGN KEY ("from_user_id") REFERENCES "auth_user"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "core_approval_delegation" ADD CONSTRAINT "core_approval_delegation_to_user_id_fkey" FOREIGN KEY ("to_user_id") REFERENCES "auth_user"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "core_approval_delegation" ADD CONSTRAINT "core_approval_delegation_created_by_user_id_fkey" FOREIGN KEY ("created_by_user_id") REFERENCES "auth_user"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "org_department" ADD CONSTRAINT "org_department_branch_id_fkey" FOREIGN KEY ("branch_id") REFERENCES "core_branch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "org_department" ADD CONSTRAINT "org_department_parent_department_id_fkey" FOREIGN KEY ("parent_department_id") REFERENCES "org_department"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "org_department" ADD CONSTRAINT "org_department_head_employee_id_fkey" FOREIGN KEY ("head_employee_id") REFERENCES "hr_employee"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "org_position" ADD CONSTRAINT "org_position_department_id_fkey" FOREIGN KEY ("department_id") REFERENCES "org_department"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "org_position" ADD CONSTRAINT "org_position_designation_id_fkey" FOREIGN KEY ("designation_id") REFERENCES "org_designation"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "org_position" ADD CONSTRAINT "org_position_reports_to_position_id_fkey" FOREIGN KEY ("reports_to_position_id") REFERENCES "org_position"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "org_holiday" ADD CONSTRAINT "org_holiday_branch_id_fkey" FOREIGN KEY ("branch_id") REFERENCES "core_branch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hr_employee" ADD CONSTRAINT "hr_employee_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth_user"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hr_employee" ADD CONSTRAINT "hr_employee_photo_attachment_id_fkey" FOREIGN KEY ("photo_attachment_id") REFERENCES "core_attachment"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hr_employee" ADD CONSTRAINT "hr_employee_branch_id_fkey" FOREIGN KEY ("branch_id") REFERENCES "core_branch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hr_employee" ADD CONSTRAINT "hr_employee_department_id_fkey" FOREIGN KEY ("department_id") REFERENCES "org_department"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hr_employee" ADD CONSTRAINT "hr_employee_position_id_fkey" FOREIGN KEY ("position_id") REFERENCES "org_position"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hr_employee" ADD CONSTRAINT "hr_employee_employment_type_id_fkey" FOREIGN KEY ("employment_type_id") REFERENCES "org_employment_type"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hr_employee" ADD CONSTRAINT "hr_employee_employment_status_id_fkey" FOREIGN KEY ("employment_status_id") REFERENCES "org_employment_status"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hr_employee" ADD CONSTRAINT "hr_employee_manager_employee_id_fkey" FOREIGN KEY ("manager_employee_id") REFERENCES "hr_employee"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hr_employee_address" ADD CONSTRAINT "hr_employee_address_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "hr_employee"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hr_employee_emergency_contact" ADD CONSTRAINT "hr_employee_emergency_contact_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "hr_employee"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hr_employee_payroll_profile" ADD CONSTRAINT "hr_employee_payroll_profile_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "hr_employee"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hr_employee_document" ADD CONSTRAINT "hr_employee_document_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "hr_employee"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hr_employee_document" ADD CONSTRAINT "hr_employee_document_document_type_id_fkey" FOREIGN KEY ("document_type_id") REFERENCES "hr_document_type"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hr_employee_document" ADD CONSTRAINT "hr_employee_document_attachment_id_fkey" FOREIGN KEY ("attachment_id") REFERENCES "core_attachment"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hr_employee_document" ADD CONSTRAINT "hr_employee_document_verified_by_user_id_fkey" FOREIGN KEY ("verified_by_user_id") REFERENCES "auth_user"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hr_employment_history" ADD CONSTRAINT "hr_employment_history_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "hr_employee"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hr_employment_history" ADD CONSTRAINT "hr_employment_history_branch_id_fkey" FOREIGN KEY ("branch_id") REFERENCES "core_branch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hr_employment_history" ADD CONSTRAINT "hr_employment_history_department_id_fkey" FOREIGN KEY ("department_id") REFERENCES "org_department"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hr_employment_history" ADD CONSTRAINT "hr_employment_history_position_id_fkey" FOREIGN KEY ("position_id") REFERENCES "org_position"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hr_employment_history" ADD CONSTRAINT "hr_employment_history_employment_type_id_fkey" FOREIGN KEY ("employment_type_id") REFERENCES "org_employment_type"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hr_employment_history" ADD CONSTRAINT "hr_employment_history_employment_status_id_fkey" FOREIGN KEY ("employment_status_id") REFERENCES "org_employment_status"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hr_employment_history" ADD CONSTRAINT "hr_employment_history_manager_employee_id_fkey" FOREIGN KEY ("manager_employee_id") REFERENCES "hr_employee"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hr_employment_history" ADD CONSTRAINT "hr_employment_history_approved_by_user_id_fkey" FOREIGN KEY ("approved_by_user_id") REFERENCES "auth_user"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hr_employment_history" ADD CONSTRAINT "hr_employment_history_source_transfer_id_fkey" FOREIGN KEY ("source_transfer_id") REFERENCES "hr_employee_transfer"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hr_contract" ADD CONSTRAINT "hr_contract_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "hr_employee"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hr_contract" ADD CONSTRAINT "hr_contract_document_attachment_id_fkey" FOREIGN KEY ("document_attachment_id") REFERENCES "core_attachment"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hr_probation_record" ADD CONSTRAINT "hr_probation_record_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "hr_employee"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hr_probation_record" ADD CONSTRAINT "hr_probation_record_contract_id_fkey" FOREIGN KEY ("contract_id") REFERENCES "hr_contract"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hr_probation_record" ADD CONSTRAINT "hr_probation_record_evaluated_by_employee_id_fkey" FOREIGN KEY ("evaluated_by_employee_id") REFERENCES "hr_employee"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hr_onboarding_case" ADD CONSTRAINT "hr_onboarding_case_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "hr_employee"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hr_onboarding_case" ADD CONSTRAINT "hr_onboarding_case_owner_user_id_fkey" FOREIGN KEY ("owner_user_id") REFERENCES "auth_user"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hr_onboarding_task" ADD CONSTRAINT "hr_onboarding_task_onboarding_case_id_fkey" FOREIGN KEY ("onboarding_case_id") REFERENCES "hr_onboarding_case"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hr_onboarding_task" ADD CONSTRAINT "hr_onboarding_task_assignee_user_id_fkey" FOREIGN KEY ("assignee_user_id") REFERENCES "auth_user"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hr_onboarding_task" ADD CONSTRAINT "hr_onboarding_task_assignee_department_id_fkey" FOREIGN KEY ("assignee_department_id") REFERENCES "org_department"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hr_offboarding_case" ADD CONSTRAINT "hr_offboarding_case_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "hr_employee"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hr_offboarding_case" ADD CONSTRAINT "hr_offboarding_case_approval_request_id_fkey" FOREIGN KEY ("approval_request_id") REFERENCES "core_approval_request"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hr_offboarding_task" ADD CONSTRAINT "hr_offboarding_task_offboarding_case_id_fkey" FOREIGN KEY ("offboarding_case_id") REFERENCES "hr_offboarding_case"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hr_offboarding_task" ADD CONSTRAINT "hr_offboarding_task_assignee_user_id_fkey" FOREIGN KEY ("assignee_user_id") REFERENCES "auth_user"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hr_exit_interview" ADD CONSTRAINT "hr_exit_interview_offboarding_case_id_fkey" FOREIGN KEY ("offboarding_case_id") REFERENCES "hr_offboarding_case"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hr_exit_interview" ADD CONSTRAINT "hr_exit_interview_conducted_by_employee_id_fkey" FOREIGN KEY ("conducted_by_employee_id") REFERENCES "hr_employee"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hr_exit_clearance_item" ADD CONSTRAINT "hr_exit_clearance_item_offboarding_case_id_fkey" FOREIGN KEY ("offboarding_case_id") REFERENCES "hr_offboarding_case"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hr_exit_clearance_item" ADD CONSTRAINT "hr_exit_clearance_item_owner_user_id_fkey" FOREIGN KEY ("owner_user_id") REFERENCES "auth_user"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hr_employee_transfer" ADD CONSTRAINT "hr_employee_transfer_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "hr_employee"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hr_employee_transfer" ADD CONSTRAINT "hr_employee_transfer_from_department_id_fkey" FOREIGN KEY ("from_department_id") REFERENCES "org_department"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hr_employee_transfer" ADD CONSTRAINT "hr_employee_transfer_to_department_id_fkey" FOREIGN KEY ("to_department_id") REFERENCES "org_department"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hr_employee_transfer" ADD CONSTRAINT "hr_employee_transfer_from_position_id_fkey" FOREIGN KEY ("from_position_id") REFERENCES "org_position"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hr_employee_transfer" ADD CONSTRAINT "hr_employee_transfer_to_position_id_fkey" FOREIGN KEY ("to_position_id") REFERENCES "org_position"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hr_employee_transfer" ADD CONSTRAINT "hr_employee_transfer_from_branch_id_fkey" FOREIGN KEY ("from_branch_id") REFERENCES "core_branch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hr_employee_transfer" ADD CONSTRAINT "hr_employee_transfer_to_branch_id_fkey" FOREIGN KEY ("to_branch_id") REFERENCES "core_branch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hr_employee_transfer" ADD CONSTRAINT "hr_employee_transfer_approval_request_id_fkey" FOREIGN KEY ("approval_request_id") REFERENCES "core_approval_request"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hr_employee_transfer" ADD CONSTRAINT "hr_employee_transfer_requested_by_user_id_fkey" FOREIGN KEY ("requested_by_user_id") REFERENCES "auth_user"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hr_employee_transfer" ADD CONSTRAINT "hr_employee_transfer_approved_by_user_id_fkey" FOREIGN KEY ("approved_by_user_id") REFERENCES "auth_user"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "auth_role_permission" ADD CONSTRAINT "auth_role_permission_role_id_fkey" FOREIGN KEY ("role_id") REFERENCES "auth_role"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "auth_role_permission" ADD CONSTRAINT "auth_role_permission_permission_id_fkey" FOREIGN KEY ("permission_id") REFERENCES "auth_permission"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "auth_role_permission" ADD CONSTRAINT "auth_role_permission_granted_by_user_id_fkey" FOREIGN KEY ("granted_by_user_id") REFERENCES "auth_user"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "auth_user_role_assignment" ADD CONSTRAINT "auth_user_role_assignment_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth_user"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "auth_user_role_assignment" ADD CONSTRAINT "auth_user_role_assignment_role_id_fkey" FOREIGN KEY ("role_id") REFERENCES "auth_role"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "auth_user_role_assignment" ADD CONSTRAINT "auth_user_role_assignment_assigned_by_user_id_fkey" FOREIGN KEY ("assigned_by_user_id") REFERENCES "auth_user"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "auth_user_role_assignment" ADD CONSTRAINT "auth_user_role_assignment_branch_id_fkey" FOREIGN KEY ("branch_id") REFERENCES "core_branch"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "auth_user_role_assignment" ADD CONSTRAINT "auth_user_role_assignment_department_id_fkey" FOREIGN KEY ("department_id") REFERENCES "org_department"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "auth_user_role_assignment" ADD CONSTRAINT "auth_user_role_assignment_location_id_fkey" FOREIGN KEY ("location_id") REFERENCES "core_location"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- ===========================================================================
-- Constraints and indexes that Prisma cannot express in the schema.
-- Source of truth: docs/database/DATABASE_SCHEMA_DESIGN.md ("raw SQL" notes).
-- ===========================================================================

-- Required for exclusion constraints on uuid equality (hr_employment_history, hr_contract).
CREATE EXTENSION IF NOT EXISTS btree_gist;

-- hr_employee: live-only uniques (BR-02, BR-06, D-18). A terminated employee keeps
-- deleted_at NULL, so the link and the work email stay with that record; a soft-deleted
-- record releases both, so a corrected assignment can reuse them.
CREATE UNIQUE INDEX "uq_hr_employee_user_id_live"
  ON "hr_employee" ("user_id") WHERE ("deleted_at" IS NULL);
CREATE UNIQUE INDEX "uq_hr_employee_work_email_live"
  ON "hr_employee" ("work_email") WHERE ("deleted_at" IS NULL);

-- core_organization: exactly one active row (schema design, core_organization rule).
CREATE UNIQUE INDEX "uq_core_organization_single_active"
  ON "core_organization" ("is_active") WHERE "is_active";

-- auth_user: uniqueness applies only to live rows so a deleted account frees its email.
CREATE UNIQUE INDEX "uq_auth_user_email_live"
  ON "auth_user" ("email") WHERE "deleted_at" IS NULL;
CREATE UNIQUE INDEX "uq_auth_user_username_live"
  ON "auth_user" ("username") WHERE "deleted_at" IS NULL;

-- org_holiday: one company-wide row per date, and one row per branch per date (F-05).
-- Two partial indexes replace the former COALESCE sentinel, which could collide with a
-- branch whose id is the nil UUID. A company-wide row and branch rows now coexist on
-- the same date without sharing a key.
CREATE UNIQUE INDEX "uq_org_holiday_date_company"
  ON "org_holiday" ("holiday_date")
  WHERE "branch_id" IS NULL;

CREATE UNIQUE INDEX "uq_org_holiday_date_branch"
  ON "org_holiday" ("holiday_date", "branch_id")
  WHERE "branch_id" IS NOT NULL;

-- Partial indexes for hot subsets.
CREATE INDEX "ix_hr_employee_category_active"
  ON "hr_employee" ("employee_category") WHERE "is_active" AND "deleted_at" IS NULL;
CREATE INDEX "ix_hr_employee_document_expiry_verified"
  ON "hr_employee_document" ("expiry_date") WHERE "status" = 'VERIFIED';
CREATE INDEX "ix_core_notification_pending"
  ON "core_notification" ("status") WHERE "status" = 'PENDING';

-- core_approval_request: one open approval per subject (decision D-05).
CREATE UNIQUE INDEX "uq_core_approval_request_open"
  ON "core_approval_request" ("subject_type", "subject_id")
  WHERE "status" IN ('PENDING', 'IN_PROGRESS');

-- core_audit_log is time-ordered and append-only; BRIN keeps the index small.
CREATE INDEX "ix_core_audit_log_occurred_at_brin"
  ON "core_audit_log" USING BRIN ("occurred_at");

-- Column attributes that Prisma cannot express ----------------------------

-- core_audit_log.changed_fields: Prisma has no optional list type, so the schema
-- cannot declare NOT NULL or a default. An event with no field-level change stores
-- an empty array, never NULL (schema design, core_audit_log rule).
ALTER TABLE "core_audit_log" ALTER COLUMN "changed_fields" SET DEFAULT '{}';
ALTER TABLE "core_audit_log" ALTER COLUMN "changed_fields" SET NOT NULL;

-- CHECK constraints ---------------------------------------------------------

ALTER TABLE "core_location"
  ADD CONSTRAINT "ck_core_location_no_self_parent"
  CHECK ("parent_location_id" IS NULL OR "parent_location_id" <> "id");

ALTER TABLE "core_attachment"
  ADD CONSTRAINT "ck_core_attachment_size_positive"
  CHECK ("size_bytes" > 0);

ALTER TABLE "core_approval_workflow_step"
  ADD CONSTRAINT "ck_core_approval_step_single_approver"
  CHECK (
    ("approver_type" = 'ROLE' AND "role_id" IS NOT NULL AND "user_id" IS NULL AND "permission_code" IS NULL) OR
    ("approver_type" = 'USER' AND "user_id" IS NOT NULL AND "role_id" IS NULL AND "permission_code" IS NULL) OR
    ("approver_type" = 'PERMISSION' AND "permission_code" IS NOT NULL AND "role_id" IS NULL AND "user_id" IS NULL) OR
    ("approver_type" IN ('MANAGER_OF_REQUESTER', 'DEPARTMENT_HEAD')
      AND "role_id" IS NULL AND "user_id" IS NULL AND "permission_code" IS NULL)
  );

ALTER TABLE "core_approval_action"
  ADD CONSTRAINT "ck_core_approval_action_comment_required"
  CHECK ("decision" NOT IN ('REJECT', 'REQUEST_CHANGES') OR "comment" IS NOT NULL);

ALTER TABLE "core_approval_delegation"
  ADD CONSTRAINT "ck_core_approval_delegation_distinct_users"
  CHECK ("from_user_id" <> "to_user_id");

ALTER TABLE "core_approval_delegation"
  ADD CONSTRAINT "ck_core_approval_delegation_window"
  CHECK ("ends_at" > "starts_at");

ALTER TABLE "org_department"
  ADD CONSTRAINT "ck_org_department_no_self_parent"
  CHECK ("parent_department_id" IS NULL OR "parent_department_id" <> "id");

ALTER TABLE "org_position"
  ADD CONSTRAINT "ck_org_position_no_self_report"
  CHECK ("reports_to_position_id" IS NULL OR "reports_to_position_id" <> "id");

ALTER TABLE "hr_employee"
  ADD CONSTRAINT "ck_hr_employee_no_self_manager"
  CHECK ("manager_employee_id" IS NULL OR "manager_employee_id" <> "id");

ALTER TABLE "hr_employee"
  ADD CONSTRAINT "ck_hr_employee_termination_after_hire"
  CHECK ("termination_date" IS NULL OR "termination_date" >= "hire_date");

ALTER TABLE "hr_employee"
  ADD CONSTRAINT "ck_hr_employee_confirmation_after_hire"
  CHECK ("confirmation_date" IS NULL OR "confirmation_date" >= "hire_date");

ALTER TABLE "hr_contract"
  ADD CONSTRAINT "ck_hr_contract_fixed_term_requires_end"
  CHECK ("contract_type" <> 'FIXED_TERM' OR "end_date" IS NOT NULL);

ALTER TABLE "hr_contract"
  ADD CONSTRAINT "ck_hr_contract_end_after_start"
  CHECK ("end_date" IS NULL OR "end_date" > "start_date");

ALTER TABLE "hr_employee_document"
  ADD CONSTRAINT "ck_hr_employee_document_expiry_after_issue"
  CHECK ("expiry_date" IS NULL OR "issue_date" IS NULL OR "expiry_date" > "issue_date");

ALTER TABLE "hr_probation_record"
  ADD CONSTRAINT "ck_hr_probation_record_end_after_start"
  CHECK ("scheduled_end_date" > "start_date");

ALTER TABLE "hr_employee_transfer"
  ADD CONSTRAINT "ck_hr_employee_transfer_distinct_departments"
  CHECK ("from_department_id" <> "to_department_id" OR "from_position_id" <> "to_position_id");

ALTER TABLE "auth_user_role_assignment"
  ADD CONSTRAINT "ck_auth_user_role_assignment_scope"
  CHECK (
    ("scope_type" IN ('GLOBAL', 'SELF')
      AND "branch_id" IS NULL AND "department_id" IS NULL AND "location_id" IS NULL) OR
    ("scope_type" = 'BRANCH'
      AND "branch_id" IS NOT NULL AND "department_id" IS NULL AND "location_id" IS NULL) OR
    ("scope_type" = 'DEPARTMENT'
      AND "department_id" IS NOT NULL AND "branch_id" IS NULL AND "location_id" IS NULL) OR
    ("scope_type" = 'LOCATION'
      AND "location_id" IS NOT NULL AND "branch_id" IS NULL AND "department_id" IS NULL)
  );

ALTER TABLE "auth_user_role_assignment"
  ADD CONSTRAINT "ck_auth_user_role_assignment_window"
  CHECK ("effective_to" IS NULL OR "effective_to" > "effective_from");

-- Exclusion constraints: no overlapping effective periods -------------------

ALTER TABLE "hr_employment_history"
  ADD CONSTRAINT "ex_hr_employment_history_no_overlap"
  EXCLUDE USING gist (
    "employee_id" WITH =,
    daterange("effective_from", "effective_to", '[)') WITH &&
  );

ALTER TABLE "hr_contract"
  ADD CONSTRAINT "ex_hr_contract_no_overlap"
  EXCLUDE USING gist (
    "employee_id" WITH =,
    daterange("start_date", "end_date", '[)') WITH &&
  );

-- auth_user_role_assignment: one in-force grant per user, role and exact scope (R7).
-- One constraint per scope type. A single constraint would have to COALESCE three
-- nullable scope columns through a sentinel uuid, which cannot be proven collision-free;
-- inside each predicate the scope columns are pinned by ck_auth_user_role_assignment_scope,
-- so plain equality is correct. Half-open ranges allow adjacent assignments, and
-- is_active keeps an administratively disabled grant out of the in-force set.
ALTER TABLE "auth_user_role_assignment"
  ADD CONSTRAINT "ex_auth_user_role_assignment_global"
  EXCLUDE USING gist (
    "user_id" WITH =,
    "role_id" WITH =,
    tstzrange("effective_from", "effective_to", '[)') WITH &&
  ) WHERE ("scope_type" = 'GLOBAL' AND "is_active");
ALTER TABLE "auth_user_role_assignment"
  ADD CONSTRAINT "ex_auth_user_role_assignment_self"
  EXCLUDE USING gist (
    "user_id" WITH =,
    "role_id" WITH =,
    tstzrange("effective_from", "effective_to", '[)') WITH &&
  ) WHERE ("scope_type" = 'SELF' AND "is_active");
ALTER TABLE "auth_user_role_assignment"
  ADD CONSTRAINT "ex_auth_user_role_assignment_branch"
  EXCLUDE USING gist (
    "user_id" WITH =,
    "role_id" WITH =,
    "branch_id" WITH =,
    tstzrange("effective_from", "effective_to", '[)') WITH &&
  ) WHERE ("scope_type" = 'BRANCH' AND "is_active");
ALTER TABLE "auth_user_role_assignment"
  ADD CONSTRAINT "ex_auth_user_role_assignment_department"
  EXCLUDE USING gist (
    "user_id" WITH =,
    "role_id" WITH =,
    "department_id" WITH =,
    tstzrange("effective_from", "effective_to", '[)') WITH &&
  ) WHERE ("scope_type" = 'DEPARTMENT' AND "is_active");
ALTER TABLE "auth_user_role_assignment"
  ADD CONSTRAINT "ex_auth_user_role_assignment_location"
  EXCLUDE USING gist (
    "user_id" WITH =,
    "role_id" WITH =,
    "location_id" WITH =,
    tstzrange("effective_from", "effective_to", '[)') WITH &&
  ) WHERE ("scope_type" = 'LOCATION' AND "is_active");

-- Append-only audit trail ---------------------------------------------------

CREATE OR REPLACE FUNCTION core_audit_log_block_mutation()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'core_audit_log is append-only: % is not permitted', TG_OP;
END;
$$;

CREATE TRIGGER trg_core_audit_log_immutable
  BEFORE UPDATE OR DELETE ON "core_audit_log"
  FOR EACH ROW EXECUTE FUNCTION core_audit_log_block_mutation();

-- Append-only employment history (BR-04) -----------------------------------
-- DELETE is always rejected. The only permitted UPDATE closes an open period by
-- setting effective_to from NULL to a value; every other historical column is compared.
-- updated_at is the sole exception to the immutable-field comparison, and the trigger
-- owns it: the caller's value is overwritten with clock_timestamp(), so it can be
-- neither backdated nor used to disguise an edit.

CREATE OR REPLACE FUNCTION hr_employment_history_guard_mutation()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'hr_employment_history is append-only: DELETE is not permitted (BR-04)';
  END IF;

  IF OLD."effective_to" IS NOT NULL THEN
    RAISE EXCEPTION 'hr_employment_history: row % is already closed and cannot be changed (BR-04)', OLD."id";
  END IF;

  IF NEW."effective_to" IS NULL THEN
    RAISE EXCEPTION 'hr_employment_history: the only permitted UPDATE closes an open period by setting effective_to (BR-04)';
  END IF;

  IF NEW."effective_to" <= OLD."effective_from" THEN
    RAISE EXCEPTION 'hr_employment_history: effective_to (%) must be later than effective_from (%)',
      NEW."effective_to", OLD."effective_from";
  END IF;

  IF NEW."id" IS DISTINCT FROM OLD."id"
     OR NEW."employee_id" IS DISTINCT FROM OLD."employee_id"
     OR NEW."effective_from" IS DISTINCT FROM OLD."effective_from"
     OR NEW."branch_id" IS DISTINCT FROM OLD."branch_id"
     OR NEW."department_id" IS DISTINCT FROM OLD."department_id"
     OR NEW."position_id" IS DISTINCT FROM OLD."position_id"
     OR NEW."employment_type_id" IS DISTINCT FROM OLD."employment_type_id"
     OR NEW."employment_status_id" IS DISTINCT FROM OLD."employment_status_id"
     OR NEW."manager_employee_id" IS DISTINCT FROM OLD."manager_employee_id"
     OR NEW."change_type" IS DISTINCT FROM OLD."change_type"
     OR NEW."change_reason" IS DISTINCT FROM OLD."change_reason"
     OR NEW."approved_by_user_id" IS DISTINCT FROM OLD."approved_by_user_id"
     OR NEW."source_transfer_id" IS DISTINCT FROM OLD."source_transfer_id"
     OR NEW."created_at" IS DISTINCT FROM OLD."created_at"
  THEN
    RAISE EXCEPTION 'hr_employment_history is append-only: only effective_to may change (BR-04)';
  END IF;

  -- Bookkeeping timestamp, owned by the database rather than the caller.
  NEW."updated_at" := clock_timestamp();

  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_hr_employment_history_append_only
  BEFORE UPDATE OR DELETE ON "hr_employment_history"
  FOR EACH ROW EXECUTE FUNCTION hr_employment_history_guard_mutation();
