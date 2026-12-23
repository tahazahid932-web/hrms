# Systems Workforce — Data Dictionary

Status: **design only**. Definitions for every model, enum and business rule in the proposed
schema. Table names match `DATABASE_SCHEMA_DESIGN.md`; diagram names match `DATABASE_ERD.md`.

## 1. Model catalogue

Owning module is the only writer of the table. "Core" tables are written by shared services.

### 1.1 Shared core (`core_`)

| Model | Table | Owning module | Description |
| --- | --- | --- | --- |
| Organization | `core_organization` | Core | The company profile; single active row |
| Branch | `core_branch` | Core | Company unit above departments (head office, plant, region) |
| Location | `core_location` | Core | Hierarchical site/building/floor/room/zone/bay/desk tree |
| Vendor | `core_vendor` | Core | External supplier or contractor used by several modules |
| Attachment | `core_attachment` | Core | File metadata; bytes stored in object storage |
| AttachmentLink | `core_attachment_link` | Core | Attaches one file to any entity (controlled polymorphism) |
| Notification | `core_notification` | Core | Outbox and delivery record for user notifications |
| NotificationPreference | `core_notification_preference` | Core | Per-user channel preference for a notification code |
| AuditLog | `core_audit_log` | Core | Append-only audit trail of sensitive and state changes |
| ApprovalWorkflow | `core_approval_workflow` | Core | Versioned approval definition for one subject type |
| ApprovalWorkflowStep | `core_approval_workflow_step` | Core | Ordered step with approver rule and SLA |
| ApprovalRequest | `core_approval_request` | Core | One in-flight approval for one subject record |
| ApprovalAction | `core_approval_action` | Core | A decision or comment recorded at a step |
| ApprovalDelegation | `core_approval_delegation` | Core | Temporary transfer of approval authority |

### 1.2 Organisation and HR (`org_`, `hr_`)

| Model | Table | Owning module | Description |
| --- | --- | --- | --- |
| Department | `org_department` | HR | Organisational unit; tree by parent department |
| Designation | `org_designation` | HR | Job title catalogue with grade and job family |
| Position | `org_position` | HR | Approved headcount slot with structural reporting line |
| EmploymentType | `org_employment_type` | HR | Terms of employment (permanent, contract, intern, …) |
| EmploymentStatus | `org_employment_status` | HR | Lifecycle state of an employment (probation, confirmed, …) |
| Holiday | `org_holiday` | HR | Public, company or optional holiday, optionally per branch |
| Employee | `hr_employee` | HR | The employment record of a person |
| EmployeeAddress | `hr_employee_address` | HR | Current, permanent and mailing addresses |
| EmployeeEmergencyContact | `hr_employee_emergency_contact` | HR | Emergency contact persons |
| EmployeePayrollProfile | `hr_employee_payroll_profile` | HR | Encrypted bank and statutory identifiers |
| DocumentType | `hr_document_type` | HR | Catalogue of required employee documents |
| EmployeeDocument | `hr_employee_document` | HR | Document held by an employee with verification state |
| EmploymentHistory | `hr_employment_history` | HR | Effective-dated timeline of structural and status changes |
| Contract | `hr_contract` | HR | Employment contract with term and status |
| ProbationRecord | `hr_probation_record` | HR | Probation period and its outcome |
| OnboardingCase | `hr_onboarding_case` | HR | Onboarding tracker for a new employee |
| OnboardingTask | `hr_onboarding_task` | HR | Individual onboarding action with owner and due date |
| OffboardingCase | `hr_offboarding_case` | HR | Exit tracker for a departing employee |
| OffboardingTask | `hr_offboarding_task` | HR | Individual exit action with owner and due date |
| ExitInterview | `hr_exit_interview` | HR | Exit interview outcome and feedback |
| ExitClearanceItem | `hr_exit_clearance_item` | HR | Per-area clearance item for an exit |
| EmployeeTransfer | `hr_employee_transfer` | HR | Requested department, branch or position move |

### 1.3 Authentication and access control (`auth_`)

| Model | Table | Owning module | Description |
| --- | --- | --- | --- |
| User | `auth_user` | Auth | Authentication principal with credentials and lock state |
| Role | `auth_role` | Auth | Named bundle of permissions |
| Permission | `auth_permission` | Auth | Single `resource.action` capability |
| RolePermission | `auth_role_permission` | Auth | Grants a permission to a role |
| UserRoleAssignment | `auth_user_role_assignment` | Auth | Grants a role to a user within an organisational scope |
| Session | `auth_session` | Auth | Active login session with hashed token |
| LoginHistory | `auth_login_history` | Auth | Successful and failed authentication attempts |
| PasswordResetToken | `auth_password_reset_token` | Auth | Single-use password reset token |
| UserAccessRestriction | `auth_user_access_restriction` | Auth | IP, time, module or location restriction on a user |

### 1.4 Attendance (`att_`)

| Model | Table | Owning module | Description |
| --- | --- | --- | --- |
| Shift | `att_shift` | Attendance | Named working window with grace and break minutes |
| WorkSchedule | `att_work_schedule` | Attendance | Weekly pattern mapping days to shifts |
| WorkScheduleDay | `att_work_schedule_day` | Attendance | One day of a weekly pattern |
| ScheduleAssignment | `att_schedule_assignment` | Attendance | Employee assigned to a schedule over a date range |
| AttendanceRecord | `att_attendance_record` | Attendance | One row per employee per work date |
| AttendanceClockEvent | `att_clock_event` | Attendance | Raw immutable clock punch |
| AttendanceCorrection | `att_attendance_correction` | Attendance | Requested fix to an attendance record |
| AttendancePolicy | `att_attendance_policy` | Attendance | Late, half-day, overtime and geofence rules |
| OvertimeRecord | `att_overtime_record` | Attendance | Overtime minutes awaiting approval or payment |
| AbsenceRecord | `att_absence_record` | Attendance | Non-leave absence (unpaid, suspension, unreported) |

### 1.5 Leave (`leave_`)

| Model | Table | Owning module | Description |
| --- | --- | --- | --- |
| LeaveType | `leave_type` | Leave | Category of leave (annual, sick, casual, maternity, unpaid) |
| LeavePolicy | `leave_policy` | Leave | Accrual, carry-forward and notice rules, optionally scoped |
| EmployeeLeavePolicy | `leave_employee_policy` | Leave | Per-employee policy override |
| LeaveBalance | `leave_balance` | Leave | Per-year counters for an employee and leave type |
| LeaveAccrual | `leave_accrual` | Leave | Immutable accrual ledger entry |
| LeaveApplication | `leave_application` | Leave | Leave request with dates, status and approval link |
| LeaveApplicationDay | `leave_application_day` | Leave | One day or half day of a leave application |
| LeaveApplicationStatusHistory | `leave_application_status_history` | Leave | Status transition timeline |

### 1.6 Payroll (`pay_`)

| Model | Table | Owning module | Description |
| --- | --- | --- | --- |
| SalaryComponent | `pay_salary_component` | Payroll | Earning, deduction or employer contribution definition |
| SalaryStructure | `pay_salary_structure` | Payroll | Named set of components with effective dates |
| SalaryStructureComponent | `pay_salary_structure_component` | Payroll | Amount or percentage of one component in a structure |
| EmployeeCompensation | `pay_employee_compensation` | Payroll | Effective-dated base salary assignment |
| EmployeeAllowance | `pay_employee_allowance` | Payroll | Recurring or one-off allowance for an employee |
| Bonus | `pay_bonus` | Payroll | Approved bonus payable in a payroll run |
| EmployeeDeduction | `pay_employee_deduction` | Payroll | Recurring or one-off deduction |
| TaxRegime | `pay_tax_regime` | Payroll | Tax rules for a country and tax year |
| TaxSlab | `pay_tax_slab` | Payroll | One bracket of a tax regime |
| PayrollPeriod | `pay_payroll_period` | Payroll | Pay month with dates and lock status |
| PayrollRun | `pay_payroll_run` | Payroll | One calculation of a period, with totals and approval |
| Payslip | `pay_payslip` | Payroll | Immutable per-employee result of a run |
| PayslipLine | `pay_payslip_line` | Payroll | Immutable component line on a payslip |
| PayrollAdjustment | `pay_payroll_adjustment` | Payroll | Arrears, recovery or correction applied to a later period |
| PayrollRunStatusHistory | `pay_payroll_run_status_history` | Payroll | Status transition timeline for a run |

### 1.7 Recruitment (`rec_`)

| Model | Table | Owning module | Description |
| --- | --- | --- | --- |
| JobVacancy | `rec_job_vacancy` | Recruitment | Open role with department, designation and headcount |
| RecruitmentStage | `rec_stage` | Recruitment | Pipeline stage definition |
| Candidate | `rec_candidate` | Recruitment | Person applying for roles |
| Application | `rec_application` | Recruitment | One candidate against one vacancy |
| ApplicationStageHistory | `rec_application_stage_history` | Recruitment | Stage transition timeline |
| Interview | `rec_interview` | Recruitment | Scheduled interview round |
| InterviewPanelist | `rec_interview_panelist` | Recruitment | Employee on an interview panel |
| InterviewEvaluation | `rec_interview_evaluation` | Recruitment | Panelist rating and recommendation |
| JobOffer | `rec_job_offer` | Recruitment | Offer with salary, start date and approval |
| HiringDecision | `rec_hiring_decision` | Recruitment | Final hire, reject or hold decision |

### 1.8 Performance (`perf_`)

| Model | Table | Owning module | Description |
| --- | --- | --- | --- |
| AppraisalCycle | `perf_appraisal_cycle` | Performance | Review period with due dates and status |
| PerformanceReview | `perf_review` | Performance | One reviewer's assessment of one employee |
| Goal | `perf_goal` | Performance | Individual, departmental or company objective |
| KpiDefinition | `perf_kpi_definition` | Performance | Reusable KPI with unit and direction |
| ReviewGoal | `perf_review_goal` | Performance | Goal score inside a review |
| Feedback | `perf_feedback` | Performance | Praise, constructive or peer feedback |

### 1.9 Training (`train_`)

| Model | Table | Owning module | Description |
| --- | --- | --- | --- |
| TrainingProgram | `train_program` | Training | Grouping of related courses, possibly mandatory |
| Course | `train_course` | Training | Teachable unit with duration and delivery mode |
| TrainingSession | `train_session` | Training | Scheduled delivery of a course |
| Enrollment | `train_enrollment` | Training | Employee enrolled in a session |
| TrainingAttendance | `train_attendance` | Training | Attendance for one session day |
| Assessment | `train_assessment` | Training | Quiz, exam or practical with pass mark |
| AssessmentResult | `train_assessment_result` | Training | Score and pass/fail for an enrollment |
| Certification | `train_certification` | Training | Certificate held by an employee with expiry |

### 1.10 Operational workforce and office services (`svc_`)

| Model | Table | Owning module | Description |
| --- | --- | --- | --- |
| ServiceCategory | `svc_category` | Services | Service catalogue entry with SLA and confirmation rules |
| ServiceRequest | `svc_request` | Services | Office service request with lifecycle timestamps |
| ServiceAssignment | `svc_assignment` | Services | Staff assignment to a request, including reassignments |
| ServiceRequestStatusHistory | `svc_request_status_history` | Services | Status transition timeline |
| ServiceEscalation | `svc_escalation` | Services | Escalation of a request to a supervisor or role |
| ServiceRequestFeedback | `svc_request_feedback` | Services | Requester rating and comment after confirmation |
| StaffServiceSkill | `svc_staff_skill` | Services | Service categories a staff member may handle |
| StaffAvailabilityWindow | `svc_staff_availability_window` | Services | Recurring weekly availability |
| StaffUnavailability | `svc_staff_unavailability` | Services | One-off block from leave, break or manual entry |
| StaffCapacity | `svc_staff_capacity` | Services | Concurrency limits and live workload counter |
| AssignmentRule | `svc_assignment_rule` | Services | Automatic assignment strategy per category |

### 1.11 Cafeteria (`cafe_`)

| Model | Table | Owning module | Description |
| --- | --- | --- | --- |
| MenuCategory | `cafe_menu_category` | Cafeteria | Grouping of food items (beverages, mains, snacks) |
| FoodItem | `cafe_food_item` | Cafeteria | Sellable item with price and dietary flags |
| CafeteriaMenu | `cafe_menu` | Cafeteria | Menu for one date and service period |
| CafeteriaMenuItem | `cafe_menu_item` | Cafeteria | Item offered on a menu with optional price override |
| CafeteriaOrder | `cafe_order` | Cafeteria | Employee order with payment state |
| CafeteriaOrderItem | `cafe_order_item` | Cafeteria | One line of an order with frozen price |
| InventoryItem | `cafe_inventory_item` | Cafeteria | Stock-kept ingredient, supply or equipment |
| StockMovement | `cafe_stock_movement` | Cafeteria | Immutable stock ledger entry |

### 1.12 IT helpdesk (`it_`)

| Model | Table | Owning module | Description |
| --- | --- | --- | --- |
| TicketCategory | `it_ticket_category` | IT | Ticket category with default priority and SLA |
| Ticket | `it_ticket` | IT | Support ticket with priority, SLA and assignee |
| TicketAssignment | `it_ticket_assignment` | IT | Assignment of a ticket to an agent |
| TicketComment | `it_ticket_comment` | IT | Public or internal comment on a ticket |
| TicketStatusHistory | `it_ticket_status_history` | IT | Status transition timeline |
| TicketResolution | `it_ticket_resolution` | IT | Resolution type, summary and root cause |
| TicketEscalation | `it_ticket_escalation` | IT | Escalation to a user or role |

### 1.13 Asset management (`asset_`)

| Model | Table | Owning module | Description |
| --- | --- | --- | --- |
| AssetCategory | `asset_category` | Assets | Asset classification with depreciation settings |
| Asset | `asset` | Assets | Company asset with tag, status and custodian |
| AssetAssignment | `asset_assignment` | Assets | Custody period, including return details |
| AssetTransfer | `asset_transfer` | Assets | Transfer of an asset between people or departments |
| AssetMaintenance | `asset_maintenance` | Assets | Preventive or corrective maintenance record |
| AssetHistory | `asset_history` | Assets | Append-only lifecycle timeline |

### 1.14 Facilities (`fac_`)

| Model | Table | Owning module | Description |
| --- | --- | --- | --- |
| MaintenanceRequest | `fac_maintenance_request` | Facilities | Building or room maintenance request |
| MaintenanceAssignment | `fac_maintenance_assignment` | Facilities | Internal technician or external vendor assignment |
| MaintenanceInspection | `fac_maintenance_inspection` | Facilities | Scheduled or post-repair inspection |
| MaintenanceStatusHistory | `fac_maintenance_status_history` | Facilities | Status transition timeline |

### 1.15 Other office operations (`ops_`)

| Model | Table | Owning module | Description |
| --- | --- | --- | --- |
| Visitor | `ops_visitor` | Operations | Visitor identity record |
| VisitorVisit | `ops_visitor_visit` | Operations | One visit with approval, check-in and check-out |
| MeetingRoomBooking | `ops_meeting_room_booking` | Operations | Room reservation with optional setup request |
| ParkingAllocation | `ops_parking_allocation` | Operations | Parking bay allocated to an employee vehicle |
| Announcement | `ops_announcement` | Operations | Company announcement with audience and expiry |
| AnnouncementAudience | `ops_announcement_audience` | Operations | Branch, department, role or individual targeting |
| AnnouncementRead | `ops_announcement_read` | Operations | Read and acknowledgment state per user |
| Recognition | `ops_recognition` | Operations | Employee recognition award or message |
| Grievance | `ops_grievance` | Operations | Confidential grievance case |
| GrievanceComment | `ops_grievance_comment` | Operations | Case note, internal by default |
| GrievanceStatusHistory | `ops_grievance_status_history` | Operations | Status transition timeline |

### 1.16 AI and reporting (`ai_`, `rep_`)

| Model | Table | Owning module | Description |
| --- | --- | --- | --- |
| AiConversation | `ai_conversation` | AI | Assistant conversation owned by one user |
| AiMessage | `ai_message` | AI | One user, assistant, system or tool message |
| AiWorkflowExecution | `ai_workflow_execution` | AI | One assistant workflow run with input and output |
| AiActionAudit | `ai_action_audit` | AI | Every action attempted by the assistant |
| AiActionPolicy | `ai_action_policy` | AI | Server-side allow-list and human-approval requirement |
| WorkforcePlan | `rep_workforce_plan` | Reporting | Headcount, cost or coverage plan for a year |
| WorkforcePlanLine | `rep_workforce_plan_line` | Reporting | Planned headcount and cost per department |
| ReportDefinition | `rep_report_definition` | Reporting | Declarative report definition with permissions |
| ReportExecution | `rep_report_execution` | Reporting | One run of a report with output file |

Catalogue total: 158 models across 18 namespaces.

## 2. Enumerations

Values are listed in lifecycle order where the enum represents a state machine.

### 2.1 A–L

| Enum | Values | Used by |
| --- | --- | --- |
| `AbsenceStatus` | RECORDED, APPROVED, DISPUTED, CANCELLED | `att_absence_record` |
| `AbsenceType` | UNPAID, UNREPORTED, SUSPENSION, SICK_UNREPORTED, OTHER | `att_absence_record` |
| `AccountType` | EMPLOYEE, CONTRACTOR, SYSTEM_ADMIN, SERVICE_ACCOUNT | `auth_user` |
| `AccrualFrequency` | NONE, MONTHLY, QUARTERLY, HALF_YEARLY, YEARLY | `leave_policy` |
| `ActorType` | USER, SYSTEM, AI_ASSISTANT, INTEGRATION | `core_audit_log` |
| `AddressType` | CURRENT, PERMANENT, MAILING | `hr_employee_address` |
| `AiConversationStatus` | ACTIVE, ARCHIVED, DELETED | `ai_conversation` |
| `AiExecutionStatus` | PENDING, RUNNING, COMPLETED, FAILED, BLOCKED, AWAITING_HUMAN_APPROVAL | `ai_workflow_execution` |
| `AiMessageRole` | USER, ASSISTANT, SYSTEM, TOOL | `ai_message` |
| `AiRiskLevel` | LOW, MEDIUM, HIGH, CRITICAL | `ai_action_audit`, `ai_action_policy` |
| `AllowanceFrequency` | MONTHLY, QUARTERLY, ANNUAL, ONE_TIME | `pay_employee_allowance`, `pay_employee_deduction` |
| `AllowanceStatus` | ACTIVE, ENDED, CANCELLED | `pay_employee_allowance` |
| `AnnouncementAudienceType` | COMPANY, BRANCH, DEPARTMENT, ROLE, INDIVIDUAL | `ops_announcement`, `ops_announcement_audience` |
| `AnnouncementCategory` | GENERAL, HR, IT, FACILITIES, SAFETY, EVENT, POLICY | `ops_announcement` |
| `AnnouncementStatus` | DRAFT, SCHEDULED, PUBLISHED, ARCHIVED | `ops_announcement` |
| `ApplicationStatus` | ACTIVE, ON_HOLD, REJECTED, WITHDRAWN, HIRED | `rec_application` |
| `AppraisalCycleStatus` | DRAFT, GOAL_SETTING, ACTIVE, REVIEW, CALIBRATION, CLOSED | `perf_appraisal_cycle` |
| `ApprovalDecision` | APPROVE, REJECT, REQUEST_CHANGES, DELEGATE, COMMENT | `core_approval_action` |
| `ApprovalStatus` | PENDING, IN_PROGRESS, APPROVED, REJECTED, CANCELLED, EXPIRED | `core_approval_request` |
| `ApprovalSubjectType` | LEAVE_APPLICATION, PAYROLL_RUN, JOB_OFFER, EMPLOYEE_TRANSFER, GRIEVANCE, MEETING_ROOM_BOOKING, VISITOR_VISIT, PARKING_ALLOCATION, BONUS, OVERTIME | `core_approval_workflow`, `core_approval_request` |
| `ApproverType` | ROLE, USER, MANAGER_OF_REQUESTER, DEPARTMENT_HEAD, PERMISSION | `core_approval_workflow_step` |
| `AssessmentResultStatus` | PASS, FAIL, PENDING, ABSENT | `train_assessment_result` |
| `AssessmentType` | QUIZ, EXAM, PRACTICAL, PROJECT, OBSERVATION | `train_assessment` |
| `AssetAssignmentStatus` | ACTIVE, RETURNED, TRANSFERRED, LOST, DAMAGED | `asset_assignment` |
| `AssetCondition` | NEW, GOOD, FAIR, POOR, DAMAGED, UNUSABLE | `asset`, `asset_assignment` |
| `AssetEventReferenceType` | ASSIGNMENT, TRANSFER, MAINTENANCE, MANUAL | `asset_history` |
| `AssetEventType` | CREATED, ASSIGNED, RETURNED, TRANSFERRED, MAINTENANCE_STARTED, MAINTENANCE_COMPLETED, STATUS_CHANGED, CONDITION_CHANGED, DISPOSED | `asset_history` |
| `AssetMaintenanceStatus` | SCHEDULED, IN_PROGRESS, COMPLETED, CANCELLED, FAILED | `asset_maintenance` |
| `AssetMaintenanceType` | PREVENTIVE, CORRECTIVE, INSPECTION, CALIBRATION, UPGRADE | `asset_maintenance` |
| `AssetStatus` | AVAILABLE, ASSIGNED, IN_MAINTENANCE, RESERVED, RETIRED, LOST, DISPOSED | `asset`, `asset_history` |
| `AssetTransferStatus` | REQUESTED, APPROVED, COMPLETED, REJECTED, CANCELLED | `asset_transfer` |
| `AssignmentMethod` | AUTOMATIC, MANUAL, SUPERVISOR_REASSIGNED, SELF_CLAIMED | `svc_assignment` |
| `AssignmentStrategy` | ROUND_ROBIN, LEAST_LOADED, LOCATION_NEAREST, SKILL_PRIORITY, MANUAL_ONLY | `svc_assignment_rule` |
| `AttachmentEntityType` | EMPLOYEE_DOCUMENT, LEAVE_APPLICATION, TICKET, TICKET_COMMENT, GRIEVANCE, ASSET, MAINTENANCE_REQUEST, CONTRACT, JOB_OFFER, CERTIFICATION, ANNOUNCEMENT, PAYSLIP, REPORT_EXECUTION, AI_MESSAGE | `core_attachment_link` |
| `AttendanceSource` | WEB, MANUAL, SYSTEM (device, mobile and import sources arrive with the integrations that produce them) | `att_attendance_record`, `att_clock_event` |
| `AttendanceStatus` | PRESENT, LATE, ABSENT, HALF_DAY, HOLIDAY, WEEKLY_OFF, MISSING_PUNCH (approved A7 set; ON_LEAVE arrives with the leave module, REMOTE, SUSPENDED and BUSINESS_TRIP with the modules that produce them) | `att_attendance_record` |
| `AuditAction` | CREATE, UPDATE, DELETE, APPROVE, REJECT, LOGIN, LOGOUT, EXPORT, VIEW_SENSITIVE, ASSIGN, ESCALATE, AI_ACTION_BLOCKED | `core_audit_log` |
| `BonusStatus` | DRAFT, PENDING_APPROVAL, APPROVED, REJECTED, PAID, CANCELLED | `pay_bonus` |
| `BonusType` | PERFORMANCE, FESTIVAL, REFERRAL, RETENTION, PROJECT, OTHER | `pay_bonus` |
| `BranchType` | HEAD_OFFICE, REGIONAL_OFFICE, PLANT, WAREHOUSE, CAFETERIA_SITE | `core_branch` |
| `CafeteriaOrderStatus` | PLACED, CONFIRMED, PREPARING, READY, DELIVERED, CANCELLED, REJECTED | `cafe_order` |
| `CafeteriaPaymentMethod` | CASH, CARD, PAYROLL_DEDUCTION, SUBSIDY | `cafe_order` |
| `CalculationBasis` | FIXED, PERCENT_OF_BASIC, PERCENT_OF_GROSS, ATTENDANCE_BASED, FORMULA, STATUTORY | `pay_salary_component` |
| `CandidateSource` | REFERRAL, JOB_PORTAL, LINKEDIN, WALK_IN, AGENCY, CAMPUS, OTHER | `rec_candidate`, `rec_application` |
| `CertificationStatus` | ACTIVE, EXPIRED, REVOKED, PENDING_VERIFICATION | `train_certification` |
| `ClearanceArea` | IT, HR, FINANCE, ASSETS, FACILITIES, SECURITY, LIBRARY | `hr_exit_clearance_item` |
| `ClearanceStatus` | PENDING, CLEARED, WAIVED, BLOCKED | `hr_exit_clearance_item` |
| `ClockEventType` | CLOCK_IN, CLOCK_OUT (break punches are not recorded in A7; the break is a shift property) | `att_clock_event` |
| `CompensationRevisionReason` | HIRE, ANNUAL_INCREMENT, PROMOTION, MARKET_ADJUSTMENT, CORRECTION | `pay_employee_compensation` |
| `ConfidentialityLevel` | HR_ONLY, INVESTIGATION_TEAM, MANAGEMENT | `ops_grievance` |
| `ContractStatus` | DRAFT, ACTIVE, EXPIRED, TERMINATED, RENEWED | `hr_contract` |
| `ContractType` | PERMANENT, FIXED_TERM, PROBATIONARY, INTERNSHIP, CONSULTANCY, DAILY_WAGE | `hr_contract` |
| `CorrectionStatus` | PENDING, APPROVED, REJECTED, CANCELLED | `att_attendance_correction` |
| `CourseLevel` | BASIC, INTERMEDIATE, ADVANCED | `train_course` |
| `DayPortion` | FULL, HALF_AM, HALF_PM | `leave_application_day` |
| `DeductionStatus` | ACTIVE, ENDED, CANCELLED | `pay_employee_deduction` |
| `DeductionType` | UNPAID_LEAVE, PENALTY, ADVANCE_RECOVERY, LOAN_INSTALLMENT, OTHER | `pay_employee_deduction` |
| `DeliveryMode` | CLASSROOM, ONLINE, BLENDED, SELF_PACED, ON_THE_JOB | `train_course` |
| `DepartmentType` | FUNCTIONAL, OPERATIONAL, SUPPORT, PROJECT | `org_department` |
| `DocumentStatus` | PENDING, VERIFIED, REJECTED, EXPIRED | `hr_employee_document` |
| `EmployeeCategory` | OFFICE, OPERATIONAL, FIELD, MANAGEMENT | `hr_employee` |
| `EmploymentChangeType` | HIRE, CONFIRMATION, TRANSFER, PROMOTION, DEMOTION, STATUS_CHANGE, MANAGER_CHANGE, CORRECTION, SEPARATION | `hr_employment_history` |
| `EmploymentStatusCategory` | ACTIVE, INACTIVE, TERMINAL | `org_employment_status` |
| `EnrollmentStatus` | NOMINATED, ENROLLED, ATTENDED, COMPLETED, FAILED, WITHDRAWN, NO_SHOW | `train_enrollment` |
| `EscalationReason` | SLA_BREACH, STAFF_UNAVAILABLE, QUALITY_ISSUE, REQUESTER_COMPLAINT, NO_ACCEPTANCE | `svc_escalation`, `it_ticket_escalation` |
| `EstablishmentType` | OFFICE, FACTORY | `hr_employee`, `leave_policy` |
| `ExitReasonCategory` | COMPENSATION, CAREER_GROWTH, MANAGEMENT, WORK_LIFE, RELOCATION, HEALTH, OTHER | `hr_exit_interview` |
| `ExitType` | RESIGNATION, TERMINATION, RETIREMENT, CONTRACT_END, ABSCONDING, DEATH | `hr_offboarding_case` |
| `FacilityMaintenanceCategory` | ELECTRICAL, PLUMBING, HVAC, CIVIL, CARPENTRY, CLEANING, SAFETY, PEST_CONTROL, OTHER | `fac_maintenance_request` |
| `FacilityRequestStatus` | OPEN, ASSIGNED, IN_PROGRESS, ON_HOLD, COMPLETED, VERIFIED, CLOSED, CANCELLED | `fac_maintenance_request` |
| `FeedbackType` | PRAISE, CONSTRUCTIVE, PEER, UPWARD, RECOGNITION | `perf_feedback` |
| `FeedbackVisibility` | RECIPIENT, RECIPIENT_AND_MANAGER, HR_ONLY | `perf_feedback` |
| `Gender` | MALE, FEMALE, OTHER, UNDISCLOSED | `hr_employee`, `leave_type` |
| `GoalDirection` | INCREASE, DECREASE, MAINTAIN, ACHIEVE | `perf_goal`, `perf_kpi_definition` |
| `GoalStatus` | DRAFT, ACTIVE, AT_RISK, ACHIEVED, MISSED, CANCELLED | `perf_goal` |
| `GoalType` | INDIVIDUAL, DEPARTMENT, COMPANY | `perf_goal` |
| `GrievanceCategory` | HARASSMENT, DISCRIMINATION, COMPENSATION, SAFETY, MANAGEMENT_CONDUCT, WORKLOAD, OTHER | `ops_grievance` |
| `GrievanceSeverity` | LOW, MEDIUM, HIGH, CRITICAL | `ops_grievance` |
| `GrievanceStatus` | SUBMITTED, ACKNOWLEDGED, UNDER_REVIEW, INVESTIGATION, ESCALATED, RESOLVED, DISMISSED, WITHDRAWN | `ops_grievance` |
| `HiringDecisionType` | HIRED, REJECTED, ON_HOLD | `rec_hiring_decision` |
| `HiringRecommendation` | STRONG_HIRE, HIRE, HOLD, NO_HIRE, STRONG_NO_HIRE | `rec_interview_evaluation` |
| `HolidayType` | PUBLIC, COMPANY, OPTIONAL, RESTRICTED | `org_holiday` |
| `InspectionOutcome` | PASS, PASS_WITH_OBSERVATIONS, FAIL, NOT_PERFORMED | `fac_maintenance_inspection` |
| `InspectionStatus` | SCHEDULED, COMPLETED, OVERDUE, CANCELLED | `fac_maintenance_inspection` |
| `InspectionType` | ROUTINE, SAFETY, FIRE, HYGIENE, POST_REPAIR | `fac_maintenance_inspection` |
| `InterviewStatus` | SCHEDULED, COMPLETED, CANCELLED, NO_SHOW, RESCHEDULED | `rec_interview` |
| `InterviewType` | PHONE, VIDEO, ONSITE, PANEL, TECHNICAL, HR, CULTURE_FIT | `rec_interview` |
| `InventoryCategory` | INGREDIENT, BEVERAGE, SUPPLY, PACKAGING, EQUIPMENT | `cafe_inventory_item` |
| `JobFamily` | MANAGEMENT, PROFESSIONAL, TECHNICAL, CLERICAL, OPERATIONAL, SUPPORT | `org_designation` |
| `LeaveApplicationStatus` | DRAFT, SUBMITTED, PENDING_APPROVAL, APPROVED, REJECTED, CANCELLED, WITHDRAWN | `leave_application` |
| `LeaveEntitlementUnit` | WORKING_DAY, CALENDAR_DAY | `leave_policy` |
| `LeaveLedgerEntryType` | ACCRUAL, OPENING, CARRY_FORWARD, EXPIRY, ADJUSTMENT | `leave_accrual` |
| `LegalVerificationStatus` | UNDER_REVIEW, PENDING_VERIFICATION, VERIFIED, NOT_APPLICABLE | `leave_policy` |
| `LocationType` | SITE, BUILDING, FLOOR, ROOM, ZONE, PARKING_BAY, DESK | `core_location` |
| `LoginFailureReason` | INVALID_CREDENTIALS, LOCKED, INACTIVE, MFA_FAILED, IP_BLOCKED | `auth_login_history` |
| `MaintenanceAssignmentStatus` | ASSIGNED, ACCEPTED, IN_PROGRESS, COMPLETED, CANCELLED, REASSIGNED | `fac_maintenance_assignment` |

### 2.2 M–Z

| Enum | Values | Used by |
| --- | --- | --- |
| `MaritalStatus` | SINGLE, MARRIED, DIVORCED, WIDOWED, OTHER | `hr_employee` |
| `MeetingBookingStatus` | REQUESTED, APPROVED, REJECTED, CANCELLED, COMPLETED, NO_SHOW | `ops_meeting_room_booking` |
| `MenuStatus` | DRAFT, PUBLISHED, ARCHIVED | `cafe_menu` |
| `ModuleCode` | HR, ATTENDANCE, LEAVE, PAYROLL, RECRUITMENT, PERFORMANCE, TRAINING, SERVICES, CAFETERIA, IT, ASSETS, FACILITIES, OPERATIONS, AUTH, AI, REPORTING | `core_audit_log`, `auth_permission`, `core_approval_workflow`, `ai_conversation`, `rep_report_definition` |
| `NotificationChannel` | IN_APP, EMAIL, SMS, PUSH | `core_notification`, `core_notification_preference` |
| `NotificationEntityType` | LEAVE_APPLICATION, TICKET, SERVICE_REQUEST, APPROVAL_REQUEST, ANNOUNCEMENT, PAYSLIP, MAINTENANCE_REQUEST | `core_notification` |
| `NotificationStatus` | PENDING, SENT, FAILED, READ, CANCELLED | `core_notification` |
| `OffboardingStatus` | INITIATED, IN_PROGRESS, CLEARANCE_PENDING, COMPLETED, CANCELLED | `hr_offboarding_case` |
| `OffboardingTaskCategory` | ASSET_RETURN, ACCESS_REVOCATION, KNOWLEDGE_TRANSFER, FINAL_SETTLEMENT, EXIT_INTERVIEW, DOCUMENTS | `hr_offboarding_task` |
| `OfferStatus` | DRAFT, PENDING_APPROVAL, APPROVED, SENT, ACCEPTED, DECLINED, EXPIRED, WITHDRAWN | `rec_job_offer` |
| `OnboardingStatus` | NOT_STARTED, IN_PROGRESS, BLOCKED, COMPLETED, CANCELLED | `hr_onboarding_case` |
| `OnboardingTaskCategory` | DOCUMENTS, IT_ACCOUNTS, ASSETS, TRAINING, PAYROLL, FACILITIES, ORIENTATION | `hr_onboarding_task` |
| `OvertimeStatus` | PENDING, APPROVED, REJECTED, PAID, CANCELLED | `att_overtime_record` |
| `PanelRole` | LEAD, INTERVIEWER, OBSERVER, HR | `rec_interview_panelist` |
| `ParkingAllocationStatus` | REQUESTED, ACTIVE, SUSPENDED, RELEASED, REJECTED | `ops_parking_allocation` |
| `PaymentMethod` | BANK_TRANSFER, CASH, CHEQUE | `hr_employee_payroll_profile` |
| `PaymentStatus` | UNPAID, PAID, WAIVED, REFUNDED, PAYROLL_DEDUCTION | `cafe_order` |
| `PayrollAdjustmentStatus` | DRAFT, PENDING_APPROVAL, APPROVED, APPLIED, REJECTED | `pay_payroll_adjustment` |
| `PayrollAdjustmentType` | ARREARS, OVERPAYMENT_RECOVERY, CORRECTION, FINAL_SETTLEMENT, OTHER | `pay_payroll_adjustment` |
| `PayrollPeriodStatus` | OPEN, PROCESSING, LOCKED, CLOSED | `pay_payroll_period` |
| `PayrollRunStatus` | DRAFT, CALCULATING, PENDING_APPROVAL, APPROVED, REJECTED, PAID, CANCELLED | `pay_payroll_run` |
| `PayslipStatus` | GENERATED, RELEASED, WITHHELD, PAID | `pay_payslip` |
| `PermissionAction` | CREATE, READ, UPDATE, DELETE, APPROVE, EXPORT, ASSIGN, EXECUTE, CONFIRM, TRANSFER, PROMOTE, STATUS_UPDATE, TERMINATE | `auth_permission` |
| `Priority` | LOW, MEDIUM, HIGH, URGENT | `svc_category`, `svc_request`, `it_ticket_category`, `it_ticket`, `fac_maintenance_request` |
| `ProbationOutcome` | PENDING, CONFIRMED, EXTENDED, TERMINATED | `hr_probation_record` |
| `RecognitionCategory` | SPOT_AWARD, ACHIEVEMENT, ANNIVERSARY, VALUES_CHAMPION, TEAMWORK, CUSTOMER_SERVICE | `ops_recognition` |
| `ReportExecutionStatus` | QUEUED, RUNNING, COMPLETED, FAILED, CANCELLED | `rep_report_execution` |
| `ReportOutputFormat` | JSON, CSV, XLSX, PDF | `rep_report_definition` |
| `ResolutionType` | FIXED, WORKAROUND, DUPLICATE, NO_FAULT_FOUND, ESCALATED_EXTERNALLY, WONT_FIX | `it_ticket_resolution` |
| `RestrictionType` | IP_ALLOWLIST, IP_BLOCKLIST, TIME_WINDOW, MODULE_BLOCK, LOCATION_RESTRICT | `auth_user_access_restriction` |
| `ReviewStatus` | DRAFT, IN_PROGRESS, SUBMITTED, ACKNOWLEDGED, CLOSED | `perf_review` |
| `ReviewType` | SELF, MANAGER, PEER, SUBORDINATE, SKIP_LEVEL, HR_CALIBRATION | `perf_review` |
| `SalaryComponentType` | EARNING, DEDUCTION, EMPLOYER_CONTRIBUTION | `pay_salary_component`, `pay_payslip_line` |
| `ScopeType` | GLOBAL, BRANCH, DEPARTMENT, LOCATION, SELF | `auth_user_role_assignment` |
| `ServiceAssignmentRole` | PRIMARY, SUPPORT, SUPERVISOR | `svc_assignment` |
| `ServiceAssignmentStatus` | OFFERED, ACCEPTED, REJECTED, COMPLETED, REASSIGNED, CANCELLED | `svc_assignment` |
| `ServicePeriod` | BREAKFAST, LUNCH, SNACKS, DINNER | `cafe_menu`, `cafe_order` |
| `ServiceRequestStatus` | SUBMITTED, ASSIGNED, ACCEPTED, IN_PROGRESS, COMPLETED, VERIFIED, CONFIRMED, CANCELLED, REJECTED | `svc_request` |
| `SkillProficiency` | TRAINEE, COMPETENT, EXPERT | `svc_staff_skill` |
| `StockMovementType` | PURCHASE, CONSUMPTION, WASTAGE, ADJUSTMENT, RETURN, TRANSFER | `cafe_stock_movement` |
| `StockReferenceType` | ORDER, PURCHASE, STOCK_COUNT, MANUAL | `cafe_stock_movement` |
| `StorageProvider` | LOCAL, S3, AZURE_BLOB, GCS | `core_attachment` |
| `TaskStatus` | PENDING, IN_PROGRESS, COMPLETED, WAIVED | `hr_onboarding_task`, `hr_offboarding_task` |
| `TicketImpact` | LOW, MEDIUM, HIGH, CRITICAL | `it_ticket` |
| `TicketStatus` | NEW, OPEN, ASSIGNED, IN_PROGRESS, PENDING_REQUESTER, RESOLVED, CLOSED, CANCELLED | `it_ticket` |
| `TicketUrgency` | LOW, MEDIUM, HIGH | `it_ticket` |
| `TrainingAttendanceStatus` | PRESENT, ABSENT, LATE, PARTIAL | `train_attendance` |
| `TrainingCategory` | ONBOARDING, COMPLIANCE, TECHNICAL, SOFT_SKILLS, SAFETY, LEADERSHIP, OPERATIONAL | `train_program` |
| `TrainingSessionStatus` | SCHEDULED, ONGOING, COMPLETED, CANCELLED | `train_session` |
| `TransferStatus` | DRAFT, PENDING_APPROVAL, APPROVED, REJECTED, COMPLETED, CANCELLED | `hr_employee_transfer` |
| `TransferType` | DEPARTMENTAL, BRANCH, PROMOTION, DEMOTION, PROJECT | `hr_employee_transfer` |
| `UnavailabilityReason` | LEAVE, BREAK, TRAINING, SICK, MEETING, MANUAL | `svc_staff_unavailability` |
| `VacancyStatus` | DRAFT, OPEN, ON_HOLD, CLOSED, CANCELLED | `rec_job_vacancy` |
| `VehicleType` | CAR, MOTORCYCLE, BICYCLE, VAN, OTHER | `ops_parking_allocation` |
| `VendorCategory` | IT, MAINTENANCE, CAFETERIA, TRANSPORT, HOUSEKEEPING, OTHER | `core_vendor` |
| `VisitorIdType` | NATIONAL_ID, PASSPORT, DRIVING_LICENSE, EMPLOYEE_BADGE, OTHER | `ops_visitor` |
| `VisitorVisitStatus` | PRE_REGISTERED, PENDING_APPROVAL, APPROVED, CHECKED_IN, CHECKED_OUT, DENIED, CANCELLED, NO_SHOW | `ops_visitor_visit` |
| `WorkforcePlanScenario` | BASELINE, OPTIMISTIC, CONSERVATIVE | `rep_workforce_plan` |
| `WorkforcePlanStatus` | DRAFT, UNDER_REVIEW, APPROVED, ARCHIVED | `rep_workforce_plan` |
| `WorkforcePlanType` | HEADCOUNT, COST, SHIFT_COVERAGE, SKILLS | `rep_workforce_plan` |

## 3. Field semantics

| Field pattern | Meaning | Rules |
| --- | --- | --- |
| `effective_from` / `effective_to` | Half-open validity window `[from, to)` | Ranges never overlap per subject (exclusion constraint); null `effective_to` means current |
| `*_at` | Instant in UTC | Never stored in local time; render in the organisation or branch timezone |
| `*_date` | Business date | Never derived from an instant without an explicit timezone |
| `*_snapshot` | Frozen copy at generation time | Never updated; exists so historical documents stay readable after renames |
| `*_number` | Human-facing document number | Generated by the numbering service; unique index is the backstop |
| `is_immutable` | Row may not be updated | Enforced by trigger, not by convention |
| `deleted_at` | Soft delete marker | Only on the tables listed in `DATABASE_ARCHITECTURE.md` §12 |
| `bytea` (encrypted identifiers) | AES-256-GCM ciphertext written by the application | Never plaintext in the database, logs, audit diffs or exports; decrypt only in the owning service (`DATABASE_ARCHITECTURE.md` §19.1) |
| `would_recommend`, `would_rehire` | Three-state answer on an exit interview | `true` = yes, `false` = no, `NULL` = unanswered or not applicable |
| `status` | State machine position | Transitions validated in the service layer; history table records each move |
| `scope_type` + scope FKs | Authorisation scope | Exactly one scope column set, matching the type |
| `subject_type` + `subject_id` | Polymorphic reference | Allowed only in the three registered tables |

## 4. Business rules

### Identity and employment

- **BR-01** A `User` may exist without an `Employee` (system administrator, service account). An
  `Employee` may exist without a `User` (operational staff who never log in).
- **BR-02** `hr_employee.user_id` is unique among non-deleted employees: at most one live
  employment record per account. A soft-deleted record keeps the link so the audit trail survives,
  and a corrected record may take the account over. A terminated employee is not soft-deleted, so
  it keeps its link.
- **BR-03** An employee has exactly one current `position_id`. Department and branch on the employee
  are derived from the position and maintained by the transfer service.
- **BR-04** `hr_employment_history` is append-only. A change closes the previous row
  (`effective_to`) and inserts a new one in the same transaction. Enforced by
  `trg_hr_employment_history_append_only`: `DELETE` is rejected, and the only permitted `UPDATE`
  closes an open period by setting `effective_to`.
- **BR-05** An employee with an `EmploymentStatus` whose category is `TERMINAL` cannot be assigned
  new assets, shifts, training or payroll runs.
- **BR-06** `employee_number` is permanently unique and is never reused, including after soft
  deletion (BR-59). `work_email` is unique among non-deleted employees, so a rehired person or a
  recycled mailbox may reuse the address once the previous record is soft-deleted.
- **BR-07** A transfer is applied only after its approval request reaches `APPROVED`; applying it
  writes `hr_employment_history` and updates the employee row in one transaction.

### Authentication and access

- **BR-08** Passwords are stored as Argon2id hashes; reset and session tokens as SHA-256 hashes.
  Plaintext credentials never appear in any table, log or audit row.
- **BR-09** A role assignment requires exactly one scope. Approval permissions require an explicit
  grant; they are never inherited from a broader read role.
- **BR-10** Locking a user (`is_locked`) revokes active sessions in the same transaction.
- **BR-11** Every failed login is recorded in `auth_login_history`, including attempts for unknown
  emails (`user_id` null).
- **BR-12** Access restrictions are additive: an active restriction overrides any role grant.

### Attendance

- **BR-13** `att_clock_event` is append-only. Corrections create `att_attendance_correction` rows;
  they never rewrite a punch.
- **BR-14** `att_attendance_record` is unique per employee per work date and is recomputed from
  punches, schedule, policy, holiday calendar and approved leave.
- **BR-15** `status = ON_LEAVE` requires `leave_application_id`; an approved leave day cannot also
  be `PRESENT`.
- **BR-16** Overtime is payable only when `status = APPROVED`; the payslip line reference is written
  when the run is calculated.
- **BR-17** Attendance policy resolution order: explicit employee policy (none in v1) → department →
  branch → global, most specific effective on the work date.

### Leave

- **BR-18** A leave application is submitted only if the employee has enough available balance,
  computed as entitled + accrued + carried forward + adjusted − used − pending.
- **BR-19** Submitting a leave application increments `pending_days`; approval moves days from
  pending to used; rejection releases them.
- **BR-20** `leave_accrual` is the ledger of record. `leave_balance` is a cache that can be rebuilt
  from the ledger at any time.
- **BR-21** Approved leave writes `att_attendance_record` rows with status `ON_LEAVE` for every
  working day in range.
- **BR-22** Leave cannot be approved by the applicant, and cannot be approved by a user without the
  configured approver role or permission.

### Payroll

- **BR-23** Only one `PayrollRun` per period may be `APPROVED` or `PAID` at a time.
- **BR-24** The approver of a run must differ from the user who calculated it.
- **BR-25** Approved payslips and lines are immutable. Corrections are applied through
  `pay_payroll_adjustment` in a later period, or a new run with `run_number > 1`.
- **BR-26** `net_amount = gross_amount − total_deductions`; `gross_amount` equals the sum of
  `EARNING` lines; `total_deductions` equals the sum of `DEDUCTION` lines. Verified before approval.
- **BR-27** Payslip snapshot columns (employee number, department, designation, component names)
  are written once and never refreshed.
- **BR-28** An employee may read only their own payslips; payroll roles may read within their scope.
- **BR-29** A payroll period cannot be `LOCKED` while an adjustment targeting it is unapproved.
- **BR-30** Bonus payment requires an approved approval request and writes `payroll_run_id` when paid.

### Recruitment, performance, training

- **BR-31** One application per candidate per vacancy; a candidate may apply to several vacancies.
- **BR-32** An offer requires an approved approval request before `status` may become `SENT`.
- **BR-33** Hiring an application creates (or links) an `hr_employee` row and records
  `hired_employee_id`; the vacancy closes when hires equal `vacancies_count`.
- **BR-34** A review is visible to the reviewee only after `status = SUBMITTED`.
- **BR-35** A goal with `goal_type = INDIVIDUAL` requires `owner_employee_id`; `DEPARTMENT` requires
  `department_id`.
- **BR-36** A certification with `expiry_date` in the past becomes `EXPIRED` by the nightly job, and
  a compliance report flags the employee.

### Operational services

- **BR-37** A service request follows SUBMITTED → ASSIGNED → ACCEPTED → IN_PROGRESS → COMPLETED →
  VERIFIED → CONFIRMED; skipping a step is rejected by the service layer.
- **BR-38** Only one active `PRIMARY` assignment exists per request; reassignment closes the old
  assignment with status `REASSIGNED` and links it through `reassigned_from_assignment_id`.
- **BR-39** A staff member cannot be assigned a category they have no active `svc_staff_skill` for.
- **BR-40** Automatic assignment considers only staff who are available (availability window,
  no unavailability block), under capacity, and not on approved leave.
- **BR-41** `svc_staff_capacity.current_active_requests` changes only inside the assignment
  transaction.
- **BR-42** An SLA breach or a request with no acceptance past its due time creates a
  `svc_escalation` row and sets `is_escalated`; escalation never changes ownership silently.
- **BR-43** Requester confirmation is required only when the category sets
  `requires_requester_confirmation`; otherwise `VERIFIED` is terminal.

### Workplace operations

- **BR-44** A room booking is allowed only on a `Location` of type `ROOM` with `is_bookable = true`,
  and only if no active booking overlaps the interval.
- **BR-45** A visitor visit cannot be checked in before approval and cannot be checked out before
  check-in.
- **BR-46** A parking bay can have one active allocation; a vehicle can hold one active bay.
- **BR-47** Grievance visibility is limited to the reporter (unless anonymous), the investigator,
  and users with `grievance.case.read`; the accused never sees case content.
- **BR-48** An announcement targets at least one audience row when `audience_type` is not `COMPANY`.

### Assets and facilities

- **BR-49** An asset has at most one `ACTIVE` assignment. Return writes `returned_at`,
  `condition_on_return` and the receiving user on the same row.
- **BR-50** `asset.status` and `asset.current_custodian_employee_id` are updated only by the
  assignment, transfer and maintenance services, and every change appends `asset_history`.
- **BR-51** A maintenance request is `VERIFIED` only by a user other than the person who completed
  the work.
- **BR-52** An inspection with outcome `FAIL` requires a follow-up `fac_maintenance_request`.

### AI and audit

- **BR-53** The AI may read only through the requesting user's permissions; `ai_action_audit` records
  the permission checked and the outcome for every attempt.
- **BR-54** The AI may never approve payroll, leave, grievances or employment actions. Those action
  codes are seeded in `ai_action_policy` with `is_allowed = false`.
- **BR-55** Any consequential AI action must create `ai_workflow_execution` with
  `requires_human_approval = true` and an `approval_request_id`; the human decision is recorded in
  `core_approval_action`.
- **BR-56** `core_audit_log` is append-only and stores redacted values for secrets, tokens, bank
  numbers and national identifiers. Redaction is done by one central utility
  (`server/src/utils/auditRedaction.js`) that replaces a matched value with `***` whatever its type.
  Keys are matched after lower-casing and stripping separators, so `password_hash`, `passwordHash`
  and `PASSWORD` all match, and ciphertext suffixes (`*_encrypted`, `*_ciphertext`) are matched on
  their base name. No audit-writing service is connected to it yet (F-03).

### Cross-cutting

- **BR-57** Every state change that a user can see in a timeline writes a `*_status_history` row in
  the same transaction as the status update.
- **BR-58** Uniqueness on a table with `deleted_at` follows the identifier's role. Identifiers that
  appear in historical records, exports or integrations are permanently unique, even after soft
  deletion. Reusable contact or account identifiers are unique among non-deleted rows only, through
  a partial index (`WHERE deleted_at IS NULL`). The classification is in
  `DATABASE_SCHEMA_DESIGN.md` section 0, "Uniqueness classes".
- **BR-59** Document numbers are generated inside the creating transaction and are never reused,
  including after soft deletion. `employee_number` is such a number, which is why it is permanently
  unique rather than live-only.
- **BR-60** Amounts are summed with `numeric`, never floating point; rounding is applied per line,
  and totals are the sum of rounded lines.
- **BR-61** Sensitive identifiers - the organisation and vendor tax identifiers, bank and tax
  identifiers, and MFA secrets - are stored as AES-256-GCM ciphertext in `bytea` columns. The key lives in the
  environment or a secret manager, never in the database or the repository. Plaintext is never
  logged, audited or exported.
- **BR-62** A role assignment is in force only when `is_active` is true and the current time falls
  inside its half-open `[effective_from, effective_to)` window. Two in-force assignments for the
  same user, role and exact scope may not overlap.
- **BR-63** Evidence is never removed by cascade. An employee, an approval request or an offboarding
  case cannot be deleted while documents, payroll identifiers, approval decisions, exit interviews,
  clearance items or exit tasks reference it; those foreign keys are `RESTRICT` (F-01).
