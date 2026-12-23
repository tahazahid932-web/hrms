# Systems Workforce — Entity Relationship Diagrams

Status: **design only**. Diagrams use the Prisma model names from `DATABASE_SCHEMA_DESIGN.md`
and `DATABASE_DATA_DICTIONARY.md`. Cardinality symbols are Mermaid's: `||--o{` is one-to-many,
`||--||` one-to-one, `}o--o{` many-to-many through a join table, `||--o|` one-to-zero-or-one.

Only attributes that carry meaning for the diagram are shown; every table also has `id`,
`created_at` and `updated_at`.

## 1. Shared core, approvals, audit, notifications, attachments

```mermaid
erDiagram
    Organization ||--o{ Branch : "has"
    Branch ||--o{ Location : "contains"
    Location ||--o{ Location : "parent of"
    Organization ||--o| Attachment : "logo"
    Attachment ||--o{ AttachmentLink : "attached through"
    User ||--o{ Attachment : "uploads"
    User ||--o{ Notification : "receives"
    User ||--o{ NotificationPreference : "configures"
    User ||--o{ ApprovalRequest : "raises"
    ApprovalWorkflow ||--o{ ApprovalWorkflowStep : "defines"
    ApprovalWorkflow ||--o{ ApprovalRequest : "instantiated as"
    ApprovalRequest ||--o{ ApprovalAction : "records"
    ApprovalWorkflowStep ||--o{ ApprovalAction : "decides at"
    User ||--o{ ApprovalAction : "acts"
    User ||--o{ ApprovalDelegation : "delegates from"
    User ||--o{ AuditLog : "performs"
    AiWorkflowExecution ||--o{ AuditLog : "attributed to"

    Organization {
        uuid id PK
        varchar legal_name
        char default_currency
        varchar timezone
    }
    Branch {
        uuid id PK
        varchar code UK
        enum branch_type
    }
    Location {
        uuid id PK
        varchar code UK
        enum location_type
        uuid parent_location_id FK
        integer capacity
        boolean is_bookable
    }
    Vendor {
        uuid id PK
        varchar code UK
        enum vendor_category
    }
    Attachment {
        uuid id PK
        varchar storage_key UK
        char checksum_sha256
        boolean is_confidential
    }
    AttachmentLink {
        uuid id PK
        uuid attachment_id FK
        enum entity_type
        uuid entity_id
    }
    Notification {
        uuid id PK
        uuid recipient_user_id FK
        enum channel
        enum status
    }
    NotificationPreference {
        uuid id PK
        uuid user_id FK
        varchar notification_code
        enum channel
    }
    ApprovalWorkflow {
        uuid id PK
        varchar code
        enum subject_type
        integer version
    }
    ApprovalWorkflowStep {
        uuid id PK
        uuid workflow_id FK
        smallint sequence
        enum approver_type
    }
    ApprovalRequest {
        uuid id PK
        uuid workflow_id FK
        enum subject_type
        uuid subject_id
        enum status
    }
    ApprovalAction {
        uuid id PK
        uuid approval_request_id FK
        uuid actor_user_id FK
        enum decision
    }
    ApprovalDelegation {
        uuid id PK
        uuid from_user_id FK
        uuid to_user_id FK
        timestamptz starts_at
    }
    AuditLog {
        uuid id PK
        uuid actor_user_id FK
        enum action
        varchar entity_type
        uuid entity_id
        jsonb before_data
        jsonb after_data
    }
```

## 2. Organisation and HR

```mermaid
erDiagram
    Branch ||--o{ Department : "contains"
    Department ||--o{ Department : "parent of"
    Department ||--o{ Position : "defines"
    Designation ||--o{ Position : "typed by"
    Position ||--o{ Position : "reports to"
    Position ||--o{ Employee : "filled by"
    EmploymentType ||--o{ Employee : "classifies"
    EmploymentStatus ||--o{ Employee : "states"
    Department ||--o{ Employee : "current department"
    Employee ||--o{ Employee : "manages"
    User ||--o{ Employee : "login for, max one live"
    Employee ||--o{ EmployeeAddress : "has"
    Employee ||--o{ EmployeeEmergencyContact : "has"
    Employee ||--o| EmployeePayrollProfile : "paid through"
    DocumentType ||--o{ EmployeeDocument : "types"
    Employee ||--o{ EmployeeDocument : "holds"
    Attachment ||--o{ EmployeeDocument : "stored as"
    Employee ||--o{ EmploymentHistory : "timeline"
    Employee ||--o{ Contract : "signs"
    Contract ||--o{ ProbationRecord : "evaluated by"
    Employee ||--o| OnboardingCase : "onboards"
    OnboardingCase ||--o{ OnboardingTask : "requires"
    Employee ||--o| OffboardingCase : "exits"
    OffboardingCase ||--o{ OffboardingTask : "requires"
    OffboardingCase ||--o| ExitInterview : "records"
    OffboardingCase ||--o{ ExitClearanceItem : "clears"
    Employee ||--o{ EmployeeTransfer : "moves"
    Department ||--o{ EmployeeTransfer : "from department"
    ApprovalRequest ||--o{ EmployeeTransfer : "approves"
    Branch ||--o{ Holiday : "observes"

    Department {
        uuid id PK
        varchar code UK
        uuid parent_department_id FK
        uuid head_employee_id FK
    }
    Designation {
        uuid id PK
        varchar code UK
        smallint grade_level
        enum job_family
    }
    Position {
        uuid id PK
        varchar code UK
        uuid department_id FK
        uuid designation_id FK
        uuid reports_to_position_id FK
    }
    EmploymentType {
        uuid id PK
        varchar code UK
        boolean is_contractor
    }
    EmploymentStatus {
        uuid id PK
        varchar code UK
        enum status_category
    }
    Holiday {
        uuid id PK
        date holiday_date
        enum holiday_type
    }
    Employee {
        uuid id PK
        varchar employee_number UK
        varchar work_email UK
        uuid department_id FK
        uuid position_id FK
        uuid manager_employee_id FK
        uuid user_id FK
        date hire_date
        enum employee_category
    }
    EmployeeAddress {
        uuid id PK
        uuid employee_id FK
        enum address_type
    }
    EmployeeEmergencyContact {
        uuid id PK
        uuid employee_id FK
        varchar phone
    }
    EmployeePayrollProfile {
        uuid id PK
        uuid employee_id FK
        bytea account_number_encrypted
        enum payment_method
    }
    DocumentType {
        uuid id PK
        varchar code UK
        boolean is_confidential
    }
    EmployeeDocument {
        uuid id PK
        uuid employee_id FK
        uuid document_type_id FK
        date expiry_date
        enum status
    }
    EmploymentHistory {
        uuid id PK
        uuid employee_id FK
        date effective_from
        date effective_to
        enum change_type
    }
    Contract {
        uuid id PK
        varchar contract_number UK
        uuid employee_id FK
        enum contract_type
        date start_date
        date end_date
    }
    ProbationRecord {
        uuid id PK
        uuid employee_id FK
        uuid contract_id FK
        enum outcome
    }
    OnboardingCase {
        uuid id PK
        uuid employee_id FK
        enum status
    }
    OnboardingTask {
        uuid id PK
        uuid onboarding_case_id FK
        enum status
    }
    OffboardingCase {
        uuid id PK
        uuid employee_id FK
        enum exit_type
        enum status
    }
    OffboardingTask {
        uuid id PK
        uuid offboarding_case_id FK
        enum status
    }
    ExitInterview {
        uuid id PK
        uuid offboarding_case_id FK
        enum primary_reason
    }
    ExitClearanceItem {
        uuid id PK
        uuid offboarding_case_id FK
        enum clearance_area
        enum status
    }
    EmployeeTransfer {
        uuid id PK
        uuid employee_id FK
        date effective_date
        enum status
    }
```

The `User` to `Employee` edge is drawn one-to-many because a soft-deleted employment record keeps
its account link for audit. At most one live record per account is enforced by the partial unique
index `uq_hr_employee_user_id_live ... WHERE deleted_at IS NULL` (BR-02, D-18); `work_email` is
live-only unique by the same rule, while `employee_number` is permanently unique.

## 3. Authentication and access control

```mermaid
erDiagram
    User ||--o{ UserRoleAssignment : "holds"
    Role ||--o{ UserRoleAssignment : "granted through"
    Role ||--o{ RolePermission : "bundles"
    Permission ||--o{ RolePermission : "included in"
    Branch ||--o{ UserRoleAssignment : "scopes"
    Department ||--o{ UserRoleAssignment : "scopes"
    Location ||--o{ UserRoleAssignment : "scopes"
    User ||--o{ AuthSession : "opens"
    User ||--o{ AuthLoginHistory : "attempts, user optional"
    User ||--o{ PasswordResetToken : "requests, deferred"
    User ||--o{ UserAccessRestriction : "restricted by, deferred"
    Role ||--o{ ApprovalWorkflowStep : "approver role"

    User {
        uuid id PK
        varchar email UK
        varchar username UK
        varchar password_hash
        enum account_type
        boolean is_active
    }
    Role {
        uuid id PK
        varchar code UK
        smallint priority
        boolean is_system
    }
    Permission {
        uuid id PK
        varchar code UK
        enum module
        enum action
        boolean is_sensitive
    }
    RolePermission {
        uuid id PK
        uuid role_id FK
        uuid permission_id FK
    }
    UserRoleAssignment {
        uuid id PK
        uuid user_id FK
        uuid role_id FK
        enum scope_type
        uuid branch_id FK
        uuid department_id FK
        uuid location_id FK
    }
    AuthSession {
        uuid id PK
        uuid user_id FK
        char token_hash UK
        inet ip_address
        varchar user_agent
        timestamptz issued_at
        timestamptz last_seen_at
        timestamptz expires_at
        timestamptz revoked_at
        varchar revoke_reason
    }
    AuthLoginHistory {
        uuid id PK
        uuid user_id FK
        varchar email_attempted
        boolean success
        enum failure_reason
        inet ip_address
        varchar user_agent
        timestamptz occurred_at
    }
    PasswordResetToken {
        uuid id PK
        uuid user_id FK
        char token_hash UK
        timestamptz expires_at
    }
    UserAccessRestriction {
        uuid id PK
        uuid user_id FK
        enum restriction_type
        varchar value
    }
```

`AuthSession` (`auth_session`) and `AuthLoginHistory` (`auth_login_history`) exist in the schema.
The session table stores only the SHA-256 hash of the opaque session identifier, so the diagram
shows `token_hash` and never a raw token. `auth_login_history.user_id` is nullable: an attempt
against an unknown email address is recorded with no user, which is why the edge reads one user to
many attempts and its label marks the user optional. Both foreign keys are `ON DELETE RESTRICT`, so
deleting an account cannot erase session or login evidence.

Neither table carries `created_at`/`updated_at`; `issued_at`/`last_seen_at` and `occurred_at` carry
the row lifecycle, matching `auth_role_permission`.

`PasswordResetToken` and `UserAccessRestriction` remain design-only and are not modelled: the
approved initial password reset is administrator-controlled and issues no token, and access
restrictions are deferred to a security-hardening milestone (BR-12 designed but not enforced).

## 4. Attendance and scheduling

```mermaid
erDiagram
    Shift ||--o{ WorkScheduleDay : "used on"
    WorkSchedule ||--o{ WorkScheduleDay : "defines"
    WorkSchedule ||--o{ ScheduleAssignment : "assigned as"
    Employee ||--o{ ScheduleAssignment : "works"
    Shift ||--o{ AttendanceRecord : "expected by"
    AttendancePolicy ||--o{ AttendanceRecord : "evaluated with"
    Employee ||--o{ AttendanceRecord : "has"
    Employee ||--o{ AttendanceClockEvent : "punches"
    AttendanceRecord ||--o{ AttendanceClockEvent : "aggregates"
    Location ||--o{ AttendanceClockEvent : "located at"
    AttendanceRecord ||--o{ AttendanceCorrection : "corrected by"
    Employee ||--o{ OvertimeRecord : "earns"
    AttendanceRecord ||--o| OvertimeRecord : "produces"
    Employee ||--o{ AbsenceRecord : "has"

    Shift {
        uuid id PK
        varchar code UK
        time start_time
        time end_time
        smallint grace_minutes
    }
    WorkSchedule {
        uuid id PK
        varchar code UK
        smallint_array weekly_off_days
    }
    WorkScheduleDay {
        uuid id PK
        uuid work_schedule_id FK
        smallint day_of_week
        uuid shift_id FK
    }
    ScheduleAssignment {
        uuid id PK
        uuid employee_id FK
        uuid work_schedule_id FK
        date effective_from
    }
    AttendancePolicy {
        uuid id PK
        varchar code UK
        smallint grace_minutes
        date effective_from
    }
    AttendanceRecord {
        uuid id PK
        uuid employee_id FK
        date work_date
        enum status
        enum source
        integer worked_minutes
        integer overtime_minutes
        integer late_minutes
    }
    AttendanceClockEvent {
        uuid id PK
        uuid employee_id FK
        enum event_type
        timestamptz occurred_at
        enum source
    }
    AttendanceCorrection {
        uuid id PK
        uuid attendance_record_id FK
        enum status
        uuid reviewed_by_user_id FK
    }
    OvertimeRecord {
        uuid id PK
        uuid employee_id FK
        date work_date
        integer minutes
        enum status
    }
    AbsenceRecord {
        uuid id PK
        uuid employee_id FK
        date start_date
        enum absence_type
    }
```

## 5. Leave management

```mermaid
erDiagram
    LeaveType ||--o{ LeavePolicy : "governed by"
    LeavePolicy ||--o{ EmployeeLeavePolicy : "overridden by"
    Employee ||--o{ EmployeeLeavePolicy : "assigned"
    Employee ||--o{ LeaveBalance : "holds"
    LeaveType ||--o{ LeaveBalance : "typed"
    LeaveBalance ||--o{ LeaveAccrual : "ledger"
    Employee ||--o{ LeaveApplication : "applies"
    LeaveType ||--o{ LeaveApplication : "typed"
    LeavePolicy ||--o{ LeaveApplication : "evaluated with"
    LeaveApplication ||--o{ LeaveApplicationDay : "split into"
    LeaveApplication ||--o{ LeaveApplicationStatusHistory : "timeline"
    ApprovalRequest ||--o| LeaveApplication : "approves"
    Attachment ||--o| LeaveApplication : "supports"
    AttendanceRecord ||--o| LeaveApplication : "reflected in"

    LeaveType {
        uuid id PK
        varchar code UK
        boolean is_paid
        boolean requires_document
    }
    LeavePolicy {
        uuid id PK
        varchar code UK
        uuid leave_type_id FK
        enum accrual_frequency
        numeric accrual_amount
        date effective_from
    }
    EmployeeLeavePolicy {
        uuid id PK
        uuid employee_id FK
        uuid leave_policy_id FK
        date effective_from
    }
    LeaveBalance {
        uuid id PK
        uuid employee_id FK
        uuid leave_type_id FK
        smallint period_year
        numeric entitled_days
        numeric used_days
        numeric pending_days
    }
    LeaveAccrual {
        uuid id PK
        uuid employee_id FK
        uuid leave_type_id FK
        smallint period_year
        numeric accrued_days
    }
    LeaveApplication {
        uuid id PK
        varchar application_number UK
        uuid employee_id FK
        uuid leave_type_id FK
        date start_date
        date end_date
        enum status
    }
    LeaveApplicationDay {
        uuid id PK
        uuid leave_application_id FK
        date leave_date
        enum day_portion
        numeric days
    }
    LeaveApplicationStatusHistory {
        uuid id PK
        uuid leave_application_id FK
        enum to_status
        timestamptz occurred_at
    }
```

## 6. Payroll

```mermaid
erDiagram
    SalaryComponent ||--o{ SalaryStructureComponent : "included in"
    SalaryStructure ||--o{ SalaryStructureComponent : "composed of"
    SalaryStructure ||--o{ EmployeeCompensation : "applied as"
    Employee ||--o{ EmployeeCompensation : "earns"
    SalaryComponent ||--o{ EmployeeAllowance : "paid as"
    Employee ||--o{ EmployeeAllowance : "receives"
    SalaryComponent ||--o{ EmployeeDeduction : "deducted as"
    Employee ||--o{ EmployeeDeduction : "subject to"
    Employee ||--o{ Bonus : "awarded"
    TaxRegime ||--o{ TaxSlab : "defines"
    TaxRegime ||--o{ EmployeePayrollProfile : "applies to"
    PayrollPeriod ||--o{ PayrollRun : "processed in"
    PayrollRun ||--o{ Payslip : "generates"
    Payslip ||--o{ PayslipLine : "itemises"
    SalaryComponent ||--o{ PayslipLine : "reported as"
    Employee ||--o{ Payslip : "receives"
    PayrollPeriod ||--o{ PayrollAdjustment : "adjusted in"
    Employee ||--o{ PayrollAdjustment : "adjusted"
    PayrollRun ||--o{ PayrollRunStatusHistory : "timeline"
    ApprovalRequest ||--o| PayrollRun : "approves"
    ApprovalRequest ||--o| Bonus : "approves"
    ApprovalRequest ||--o| PayrollAdjustment : "approves"
    PayslipLine ||--o| OvertimeRecord : "pays"
    Bonus ||--o| PayrollRun : "paid in"

    SalaryComponent {
        uuid id PK
        varchar code UK
        enum component_type
        enum calculation_basis
    }
    SalaryStructure {
        uuid id PK
        varchar code UK
        char currency
        date effective_from
    }
    SalaryStructureComponent {
        uuid id PK
        uuid salary_structure_id FK
        uuid salary_component_id FK
        numeric amount
        numeric percentage
    }
    EmployeeCompensation {
        uuid id PK
        uuid employee_id FK
        uuid salary_structure_id FK
        numeric base_amount
        date effective_from
    }
    EmployeeAllowance {
        uuid id PK
        uuid employee_id FK
        uuid salary_component_id FK
        numeric amount
        enum status
    }
    EmployeeDeduction {
        uuid id PK
        uuid employee_id FK
        uuid salary_component_id FK
        numeric amount
        enum status
    }
    Bonus {
        uuid id PK
        uuid employee_id FK
        numeric amount
        enum status
    }
    TaxRegime {
        uuid id PK
        varchar code
        smallint tax_year
    }
    TaxSlab {
        uuid id PK
        uuid tax_regime_id FK
        numeric lower_bound
        numeric upper_bound
        numeric rate_percent
    }
    PayrollPeriod {
        uuid id PK
        varchar code UK
        smallint period_year
        smallint period_month
        enum status
    }
    PayrollRun {
        uuid id PK
        uuid payroll_period_id FK
        smallint run_number
        enum status
        numeric total_net
    }
    Payslip {
        uuid id PK
        uuid payroll_run_id FK
        uuid employee_id FK
        numeric gross_amount
        numeric net_amount
        boolean is_immutable
    }
    PayslipLine {
        uuid id PK
        uuid payslip_id FK
        uuid salary_component_id FK
        numeric amount
    }
    PayrollAdjustment {
        uuid id PK
        uuid employee_id FK
        uuid payroll_period_id FK
        numeric amount
        enum status
    }
    PayrollRunStatusHistory {
        uuid id PK
        uuid payroll_run_id FK
        enum to_status
        timestamptz occurred_at
    }
```

## 7. Recruitment

```mermaid
erDiagram
    Department ||--o{ JobVacancy : "hires for"
    Designation ||--o{ JobVacancy : "typed by"
    EmploymentType ||--o{ JobVacancy : "typed by"
    JobVacancy ||--o{ Application : "receives"
    Candidate ||--o{ Application : "submits"
    RecruitmentStage ||--o{ Application : "current stage"
    Application ||--o{ ApplicationStageHistory : "moves through"
    RecruitmentStage ||--o{ ApplicationStageHistory : "from and to"
    Application ||--o{ Interview : "schedules"
    Interview ||--o{ InterviewPanelist : "staffed by"
    Interview ||--o{ InterviewEvaluation : "evaluated by"
    Application ||--o| JobOffer : "results in"
    Application ||--o| HiringDecision : "decided by"
    JobOffer ||--o| HiringDecision : "supports"
    Employee ||--o{ InterviewPanelist : "serves on"
    Employee ||--o| Application : "hired as"

    JobVacancy {
        uuid id PK
        varchar vacancy_number UK
        uuid department_id FK
        uuid designation_id FK
        enum status
    }
    RecruitmentStage {
        uuid id PK
        varchar code UK
        smallint sequence
        boolean is_terminal
    }
    Candidate {
        uuid id PK
        varchar email UK
        enum source
    }
    Application {
        uuid id PK
        uuid vacancy_id FK
        uuid candidate_id FK
        uuid current_stage_id FK
        enum status
    }
    ApplicationStageHistory {
        uuid id PK
        uuid application_id FK
        uuid to_stage_id FK
        timestamptz occurred_at
    }
    Interview {
        uuid id PK
        uuid application_id FK
        smallint round_number
        enum interview_type
        enum status
    }
    InterviewPanelist {
        uuid id PK
        uuid interview_id FK
        uuid employee_id FK
        enum panel_role
    }
    InterviewEvaluation {
        uuid id PK
        uuid interview_id FK
        uuid panelist_employee_id FK
        numeric rating
        enum recommendation
    }
    JobOffer {
        uuid id PK
        uuid application_id FK
        numeric offered_salary
        enum status
    }
    HiringDecision {
        uuid id PK
        uuid application_id FK
        enum decision
    }
```

## 8. Performance management

```mermaid
erDiagram
    AppraisalCycle ||--o{ PerformanceReview : "runs"
    Employee ||--o{ PerformanceReview : "reviewed in"
    Employee ||--o{ PerformanceReview : "reviews as"
    AppraisalCycle ||--o{ Goal : "sets"
    Employee ||--o{ Goal : "owns"
    Department ||--o{ Goal : "owns"
    Goal ||--o{ Goal : "cascades to"
    KpiDefinition ||--o{ ReviewGoal : "measures"
    PerformanceReview ||--o{ ReviewGoal : "scores"
    Goal ||--o{ ReviewGoal : "scored in"
    PerformanceReview ||--o{ Feedback : "collects"
    Employee ||--o{ Feedback : "receives"
    Employee ||--o{ Feedback : "gives"

    AppraisalCycle {
        uuid id PK
        varchar code UK
        date period_start
        date period_end
        enum status
    }
    PerformanceReview {
        uuid id PK
        uuid appraisal_cycle_id FK
        uuid employee_id FK
        uuid reviewer_employee_id FK
        enum review_type
        numeric overall_rating
    }
    Goal {
        uuid id PK
        uuid parent_goal_id FK
        uuid owner_employee_id FK
        enum goal_type
        numeric weight
        enum status
    }
    KpiDefinition {
        uuid id PK
        varchar code UK
        enum direction
    }
    ReviewGoal {
        uuid id PK
        uuid review_id FK
        uuid goal_id FK
        numeric manager_rating
    }
    Feedback {
        uuid id PK
        uuid from_employee_id FK
        uuid to_employee_id FK
        enum feedback_type
        boolean is_anonymous
    }
```

## 9. Training and development

```mermaid
erDiagram
    TrainingProgram ||--o{ Course : "groups"
    Course ||--o{ TrainingSession : "scheduled as"
    Location ||--o{ TrainingSession : "hosts"
    TrainingSession ||--o{ Enrollment : "enrols"
    Employee ||--o{ Enrollment : "attends"
    Enrollment ||--o{ TrainingAttendance : "recorded"
    Course ||--o{ Assessment : "assesses"
    TrainingSession ||--o{ Assessment : "assesses"
    Assessment ||--o{ AssessmentResult : "graded"
    Enrollment ||--o{ AssessmentResult : "receives"
    Employee ||--o{ Certification : "earns"
    Course ||--o{ Certification : "certifies"

    TrainingProgram {
        uuid id PK
        varchar code UK
        enum category
        boolean is_mandatory
    }
    Course {
        uuid id PK
        varchar code UK
        uuid program_id FK
        enum delivery_mode
    }
    TrainingSession {
        uuid id PK
        uuid course_id FK
        timestamptz start_at
        enum status
    }
    Enrollment {
        uuid id PK
        uuid session_id FK
        uuid employee_id FK
        enum status
    }
    TrainingAttendance {
        uuid id PK
        uuid enrollment_id FK
        date attendance_date
        enum status
    }
    Assessment {
        uuid id PK
        uuid course_id FK
        enum assessment_type
        numeric pass_score
    }
    AssessmentResult {
        uuid id PK
        uuid assessment_id FK
        uuid enrollment_id FK
        enum result
    }
    Certification {
        uuid id PK
        uuid employee_id FK
        uuid course_id FK
        date expiry_date
        enum status
    }
```

## 10. Operational workforce and office services

```mermaid
erDiagram
    ServiceCategory ||--o{ ServiceCategory : "parent of"
    ServiceCategory ||--o{ ServiceRequest : "typed"
    User ||--o{ ServiceRequest : "raises"
    Employee ||--o{ ServiceRequest : "raises"
    Location ||--o{ ServiceRequest : "delivered at"
    ServiceRequest ||--o{ ServiceAssignment : "assigned as"
    Employee ||--o{ ServiceAssignment : "works"
    ServiceAssignment ||--o{ ServiceAssignment : "reassigned from"
    AssignmentRule ||--o{ ServiceAssignment : "produced by"
    ServiceCategory ||--o{ AssignmentRule : "configured by"
    ServiceRequest ||--o{ ServiceRequestStatusHistory : "timeline"
    ServiceRequest ||--o{ ServiceEscalation : "escalates"
    ServiceRequest ||--o| ServiceRequestFeedback : "rated by"
    ServiceRequest ||--o| MeetingRoomBooking : "setup for"
    Employee ||--o{ StaffServiceSkill : "skilled in"
    ServiceCategory ||--o{ StaffServiceSkill : "requires"
    Employee ||--o{ StaffAvailabilityWindow : "available"
    Employee ||--o{ StaffUnavailability : "blocked"
    LeaveApplication ||--o{ StaffUnavailability : "derived from"
    Employee ||--o| StaffCapacity : "capacity"

    ServiceCategory {
        uuid id PK
        varchar code UK
        uuid parent_category_id FK
        integer default_sla_minutes
    }
    ServiceRequest {
        uuid id PK
        varchar request_number UK
        uuid service_category_id FK
        uuid requester_user_id FK
        enum priority
        enum status
        timestamptz sla_due_at
        boolean is_escalated
    }
    ServiceAssignment {
        uuid id PK
        uuid service_request_id FK
        uuid staff_employee_id FK
        enum assignment_role
        enum status
        uuid reassigned_from_assignment_id FK
    }
    ServiceRequestStatusHistory {
        uuid id PK
        uuid service_request_id FK
        enum to_status
        timestamptz occurred_at
    }
    ServiceEscalation {
        uuid id PK
        uuid service_request_id FK
        smallint level
        enum reason
    }
    ServiceRequestFeedback {
        uuid id PK
        uuid service_request_id FK
        smallint rating
    }
    StaffServiceSkill {
        uuid id PK
        uuid employee_id FK
        uuid service_category_id FK
        enum proficiency
    }
    StaffAvailabilityWindow {
        uuid id PK
        uuid employee_id FK
        smallint day_of_week
        time start_time
        time end_time
    }
    StaffUnavailability {
        uuid id PK
        uuid employee_id FK
        timestamptz starts_at
        timestamptz ends_at
        enum reason
    }
    StaffCapacity {
        uuid id PK
        uuid employee_id FK
        smallint max_concurrent_requests
        smallint current_active_requests
    }
    AssignmentRule {
        uuid id PK
        uuid service_category_id FK
        enum strategy
        smallint priority
    }
```

## 11. Cafeteria

```mermaid
erDiagram
    MenuCategory ||--o{ FoodItem : "groups"
    FoodItem ||--o{ CafeteriaMenuItem : "listed as"
    CafeteriaMenu ||--o{ CafeteriaMenuItem : "contains"
    Employee ||--o{ CafeteriaOrder : "orders"
    CafeteriaMenu ||--o{ CafeteriaOrder : "priced from"
    CafeteriaOrder ||--o{ CafeteriaOrderItem : "contains"
    FoodItem ||--o{ CafeteriaOrderItem : "ordered as"
    InventoryItem ||--o{ StockMovement : "moves"
    Employee ||--o{ StockMovement : "records"
    Vendor ||--o{ StockMovement : "supplies"

    MenuCategory {
        uuid id PK
        varchar name UK
        smallint sequence
    }
    FoodItem {
        uuid id PK
        varchar code UK
        uuid menu_category_id FK
        numeric unit_price
        boolean is_available
    }
    CafeteriaMenu {
        uuid id PK
        date menu_date
        enum service_period
        enum status
    }
    CafeteriaMenuItem {
        uuid id PK
        uuid menu_id FK
        uuid food_item_id FK
        numeric price_override
    }
    CafeteriaOrder {
        uuid id PK
        varchar order_number UK
        uuid employee_id FK
        date ordered_for_date
        enum status
        enum payment_status
        numeric total_amount
    }
    CafeteriaOrderItem {
        uuid id PK
        uuid order_id FK
        uuid food_item_id FK
        smallint quantity
        numeric amount
    }
    InventoryItem {
        uuid id PK
        varchar code UK
        enum item_category
        numeric current_stock
        numeric reorder_level
    }
    StockMovement {
        uuid id PK
        uuid inventory_item_id FK
        enum movement_type
        numeric quantity
        timestamptz occurred_at
    }
```

## 12. IT helpdesk

```mermaid
erDiagram
    TicketCategory ||--o{ TicketCategory : "parent of"
    TicketCategory ||--o{ Ticket : "categorises"
    User ||--o{ Ticket : "raises"
    Employee ||--o{ Ticket : "raises"
    Location ||--o{ Ticket : "located at"
    Asset ||--o{ Ticket : "faulty asset"
    Ticket ||--o{ TicketAssignment : "assigned"
    User ||--o{ TicketAssignment : "assignee"
    Ticket ||--o{ TicketComment : "discussion"
    Ticket ||--o{ TicketStatusHistory : "timeline"
    Ticket ||--o| TicketResolution : "resolved by"
    Ticket ||--o{ TicketEscalation : "escalates"
    Ticket ||--o{ AssetMaintenance : "triggers"

    TicketCategory {
        uuid id PK
        varchar code UK
        uuid parent_category_id FK
        enum default_priority
        integer default_sla_minutes
    }
    Ticket {
        uuid id PK
        varchar ticket_number UK
        uuid requester_user_id FK
        uuid category_id FK
        enum priority
        enum status
        timestamptz sla_due_at
        boolean is_escalated
    }
    TicketAssignment {
        uuid id PK
        uuid ticket_id FK
        uuid assignee_user_id FK
        timestamptz assigned_at
        timestamptz unassigned_at
    }
    TicketComment {
        uuid id PK
        uuid ticket_id FK
        uuid author_user_id FK
        boolean is_internal
    }
    TicketStatusHistory {
        uuid id PK
        uuid ticket_id FK
        enum to_status
        timestamptz occurred_at
    }
    TicketResolution {
        uuid id PK
        uuid ticket_id FK
        enum resolution_type
        timestamptz resolved_at
    }
    TicketEscalation {
        uuid id PK
        uuid ticket_id FK
        smallint level
        enum reason
    }
```

## 13. Asset management

```mermaid
erDiagram
    AssetCategory ||--o{ AssetCategory : "parent of"
    AssetCategory ||--o{ Asset : "classifies"
    Vendor ||--o{ Asset : "supplied"
    Location ||--o{ Asset : "located at"
    Department ||--o{ Asset : "owned by"
    Asset ||--o{ AssetAssignment : "assigned"
    Employee ||--o{ AssetAssignment : "custodian"
    Asset ||--o{ AssetTransfer : "transferred"
    Employee ||--o{ AssetTransfer : "from and to"
    Asset ||--o{ AssetMaintenance : "maintained"
    Vendor ||--o{ AssetMaintenance : "serviced by"
    Asset ||--o{ AssetHistory : "lifecycle"
    AssetMaintenance ||--o{ MaintenanceInspection : "verified by"

    AssetCategory {
        uuid id PK
        varchar code UK
        boolean is_it_asset
        boolean requires_serial_number
    }
    Asset {
        uuid id PK
        varchar asset_tag UK
        uuid category_id FK
        enum status
        enum condition
        uuid current_custodian_employee_id FK
        uuid current_location_id FK
    }
    AssetAssignment {
        uuid id PK
        uuid asset_id FK
        uuid employee_id FK
        enum status
        timestamptz returned_at
        enum condition_on_return
    }
    AssetTransfer {
        uuid id PK
        uuid asset_id FK
        uuid to_employee_id FK
        date transfer_date
        enum status
    }
    AssetMaintenance {
        uuid id PK
        uuid asset_id FK
        uuid vendor_id FK
        uuid ticket_id FK
        enum maintenance_type
        enum status
    }
    AssetHistory {
        uuid id PK
        uuid asset_id FK
        enum event_type
        timestamptz occurred_at
    }
```

## 14. Facilities

```mermaid
erDiagram
    Location ||--o{ MaintenanceRequest : "reported at"
    User ||--o{ MaintenanceRequest : "reports"
    MaintenanceRequest ||--o{ MaintenanceAssignment : "assigned"
    Employee ||--o{ MaintenanceAssignment : "internal technician"
    Vendor ||--o{ MaintenanceAssignment : "external contractor"
    MaintenanceRequest ||--o{ MaintenanceStatusHistory : "timeline"
    MaintenanceRequest ||--o{ MaintenanceInspection : "verified by"
    Location ||--o{ MaintenanceInspection : "inspected"
    Asset ||--o{ MaintenanceInspection : "inspected"

    MaintenanceRequest {
        uuid id PK
        varchar request_number UK
        uuid location_id FK
        enum category
        enum priority
        enum status
        timestamptz sla_due_at
    }
    MaintenanceAssignment {
        uuid id PK
        uuid maintenance_request_id FK
        uuid assignee_employee_id FK
        uuid vendor_id FK
        enum status
    }
    MaintenanceInspection {
        uuid id PK
        uuid location_id FK
        uuid asset_id FK
        uuid maintenance_request_id FK
        enum inspection_type
        enum outcome
        date next_due_date
    }
    MaintenanceStatusHistory {
        uuid id PK
        uuid maintenance_request_id FK
        enum to_status
        timestamptz occurred_at
    }
```

## 15. Other office operations

```mermaid
erDiagram
    Visitor ||--o{ VisitorVisit : "visits"
    Employee ||--o{ VisitorVisit : "hosts"
    Location ||--o{ VisitorVisit : "received at"
    ApprovalRequest ||--o| VisitorVisit : "approves"
    Location ||--o{ MeetingRoomBooking : "booked room"
    Employee ||--o{ MeetingRoomBooking : "books"
    ApprovalRequest ||--o| MeetingRoomBooking : "approves"
    ServiceRequest ||--o| MeetingRoomBooking : "sets up"
    Location ||--o{ ParkingAllocation : "parking bay"
    Employee ||--o{ ParkingAllocation : "allocated"
    ApprovalRequest ||--o| ParkingAllocation : "approves"
    Announcement ||--o{ AnnouncementAudience : "targets"
    Announcement ||--o{ AnnouncementRead : "read by"
    User ||--o{ AnnouncementRead : "reads"
    Employee ||--o{ Recognition : "recognised"
    Employee ||--o{ Recognition : "recognises"
    Employee ||--o{ Grievance : "raises"
    Employee ||--o{ Grievance : "investigates"
    Grievance ||--o{ GrievanceComment : "discussion"
    Grievance ||--o{ GrievanceStatusHistory : "timeline"
    ApprovalRequest ||--o| Grievance : "resolution approved"

    Visitor {
        uuid id PK
        varchar full_name
        varchar phone
        boolean is_blacklisted
    }
    VisitorVisit {
        uuid id PK
        uuid visitor_id FK
        uuid host_employee_id FK
        enum status
        timestamptz checked_in_at
        timestamptz checked_out_at
    }
    MeetingRoomBooking {
        uuid id PK
        uuid location_id FK
        uuid booked_by_employee_id FK
        timestamptz start_at
        timestamptz end_at
        enum status
        boolean setup_required
    }
    ParkingAllocation {
        uuid id PK
        uuid parking_bay_location_id FK
        uuid employee_id FK
        varchar vehicle_number
        enum status
    }
    Announcement {
        uuid id PK
        varchar title
        enum audience_type
        enum status
        timestamptz published_at
    }
    AnnouncementAudience {
        uuid id PK
        uuid announcement_id FK
        enum audience_type
        uuid department_id FK
        uuid role_id FK
    }
    AnnouncementRead {
        uuid id PK
        uuid announcement_id FK
        uuid user_id FK
        timestamptz read_at
    }
    Recognition {
        uuid id PK
        uuid recognized_employee_id FK
        uuid recognized_by_employee_id FK
        enum category
    }
    Grievance {
        uuid id PK
        varchar case_number UK
        uuid raised_by_employee_id FK
        enum category
        enum status
        enum confidentiality
    }
    GrievanceComment {
        uuid id PK
        uuid grievance_id FK
        uuid author_user_id FK
        boolean is_internal
    }
    GrievanceStatusHistory {
        uuid id PK
        uuid grievance_id FK
        enum to_status
        timestamptz occurred_at
    }
```

## 16. AI assistance and reporting

```mermaid
erDiagram
    User ||--o{ AiConversation : "owns"
    AiConversation ||--o{ AiMessage : "contains"
    AiConversation ||--o{ AiWorkflowExecution : "runs"
    User ||--o{ AiWorkflowExecution : "requests"
    AiWorkflowExecution ||--o{ AiActionAudit : "attempts"
    AiActionPolicy ||--o{ AiActionAudit : "evaluated as"
    ApprovalRequest ||--o| AiWorkflowExecution : "human decision"
    User ||--o{ WorkforcePlan : "creates"
    WorkforcePlan ||--o{ WorkforcePlanLine : "projects"
    Department ||--o{ WorkforcePlanLine : "planned for"
    Designation ||--o{ WorkforcePlanLine : "planned for"
    ReportDefinition ||--o{ ReportExecution : "executed as"
    User ||--o{ ReportExecution : "requests"
    Attachment ||--o| ReportExecution : "output"

    AiConversation {
        uuid id PK
        uuid user_id FK
        enum module_context
        enum status
    }
    AiMessage {
        uuid id PK
        uuid conversation_id FK
        enum role
        text content
    }
    AiWorkflowExecution {
        uuid id PK
        uuid requested_by_user_id FK
        varchar workflow_code
        enum status
        boolean requires_human_approval
    }
    AiActionAudit {
        uuid id PK
        uuid ai_workflow_execution_id FK
        varchar action_code
        boolean was_allowed
        enum risk_level
    }
    AiActionPolicy {
        uuid id PK
        varchar action_code UK
        boolean is_allowed
        boolean requires_human_approval
    }
    WorkforcePlan {
        uuid id PK
        varchar code
        smallint period_year
        enum plan_type
        enum status
    }
    WorkforcePlanLine {
        uuid id PK
        uuid workforce_plan_id FK
        uuid department_id FK
        integer planned_headcount
    }
    ReportDefinition {
        uuid id PK
        varchar code UK
        enum module
        enum output_format
    }
    ReportExecution {
        uuid id PK
        uuid report_definition_id FK
        uuid requested_by_user_id FK
        enum status
    }
```

## 17. Coverage note

Every one of the 158 tables in `DATABASE_SCHEMA_DESIGN.md` appears in one of the sixteen diagrams
above. Cross-namespace edges that matter operationally (employee to user, attendance to leave,
service request to room booking, ticket to asset, AI to approval) are drawn inside the diagram
where the dependent entity lives, and are listed again in section 18 of the schema design.
