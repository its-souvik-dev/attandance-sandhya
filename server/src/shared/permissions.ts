/** The full catalogue. Roles are sets of these; code checks permissions, never role names. */
export const PERMISSIONS = {
  "attendance.create": "Record own attendance",
  "attendance.read.self": "See own attendance",
  "attendance.read.team": "See attendance of assigned teams",
  "attendance.read.all": "See everyone's attendance",
  "attendance.approve": "Approve or reject attendance",
  "attendance.correct": "Correct attendance times",
  "attendance.media.view": "View attendance photographs",
  "employees.read": "See the employee directory",
  "employees.read.team": "See people on assigned teams",
  "employees.edit.team": "Edit personal details of people on assigned teams",
  "employees.create.team": "Add employees to assigned teams",
  "employees.manage": "Create and manage employee accounts",
  "teams.read": "See assigned teams",
  "teams.manage": "Create teams and assign managers",
  "shifts.manage": "Create shifts and assign them",
  "leave.request": "Request leave",
  "leave.approve": "Approve or reject leave",
  "leave.manage": "Manage leave types and holidays",
  "payouts.manage": "Create and cancel payout bills",
  "projects.manage": "Manage projects",
  "costing.read": "See cost information",
  "costing.manage": "Change cost rates",
  "reports.export": "Export reports",
  "roles.manage": "Manage roles and permissions",
  "audit.read": "Read the audit log",
} as const;

export type Permission = keyof typeof PERMISSIONS;
export type Panel = "admin" | "manager" | "employee";

const SELF: Permission[] = ["attendance.create", "attendance.read.self", "leave.request"];

export const SYSTEM_ROLES: { key: string; name: string; panel: Panel; permissions: Permission[] }[] = [
  { key: "admin", name: "Admin", panel: "admin", permissions: Object.keys(PERMISSIONS) as Permission[] },
  { key: "manager", name: "Manager", panel: "manager", permissions: [...SELF, "attendance.read.team", "attendance.approve", "leave.approve", "attendance.media.view", "teams.read", "employees.read.team", "employees.edit.team", "employees.create.team", "payouts.manage", "reports.export"] },
  { key: "employee", name: "Employee", panel: "employee", permissions: SELF },
];
