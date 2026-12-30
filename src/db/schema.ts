import type { TaskHandler } from "@cleverjs/utils";
import { desc, eq, sql } from "drizzle-orm";
import {
	check,
	foreignKey,
	index,
	integer,
	primaryKey,
	sqliteTable,
	sqliteView,
	text,
	unique,
	uniqueIndex,
} from "drizzle-orm/sqlite-core";
import { UserAccountSettings } from "../api/utils/shared-models/accountData";
import { ModerationSettings } from "../api/utils/shared-models/moderation";
import { StablePromotionSettings } from "../api/utils/shared-models/stablePromotion";
import type { PackageModel } from "../api/versions/v1/routes/packages/model";
import { PermissionHelper } from "../utils/permission-helper";
import { SQLUtils } from "./utils";

/**
 * @deprecated Use DB.Tables.users to access this table.
 */
export const users = sqliteTable("users", {
	id: integer().primaryKey({ autoIncrement: true }),

	username: text().notNull().unique(),
	display_name: text().notNull(),
	email: text().notNull().unique(),
	password_hash: text().notNull(),

	role: text({
		enum: UserAccountSettings.Roles,
	})
		.default("user")
		.notNull(),

	// null until the user confirms the address from the verification email
	email_verified_at: integer(),

	status: text({
		enum: UserAccountSettings.Statuses,
	})
		.default("active")
		.notNull(),
	suspended_at: integer(),
	suspended_reason: text(),

	created_at: SQLUtils.getCreatedAtColumn(),
});

/**
 * Email verification tokens: sent on signup and when a user changes their email address.
 * @deprecated Use DB.Tables.emailVerifications to access this table.
 */
export const emailVerifications = sqliteTable("email_verifications", {
	// sha256 of the token sent by email
	token: text().primaryKey(),
	user_id: integer()
		.notNull()
		.references(() => users.id, { onDelete: "cascade" }),
	// the address being verified
	email: text().notNull(),
	created_at: SQLUtils.getCreatedAtColumn(),
	expires_at: integer().notNull(),
});

/**
 * @deprecated Use DB.Tables.passwordResets to access this table.
 */
export const passwordResets = sqliteTable("password_resets", {
	token: text().primaryKey(),
	user_id: integer()
		.notNull()
		.references(() => users.id, { onDelete: "cascade" }),
	created_at: SQLUtils.getCreatedAtColumn(),
	expires_at: integer().notNull(),
});

/**
 * @deprecated Use DB.Tables.sessions to access this table.
 */
export const sessions = sqliteTable("sessions", {
	id: text().primaryKey(),
	hashed_token: text().notNull(),
	user_id: integer()
		.notNull()
		.references(() => users.id, { onDelete: "cascade" }),
	// we cache user role here for easier permission checking without having to join the users table, and we will check the role in users table on every update to make sure it's still valid
	user_role: text({
		enum: UserAccountSettings.Roles,
	}).notNull(),
	created_at: SQLUtils.getCreatedAtColumn(),
	expires_at: integer().notNull(),
});

/**
 * @deprecated Use DB.Tables.apiKeys to access this table.
 */
export const apiKeys = sqliteTable("api_keys", {
	id: text().primaryKey(),
	hashed_token: text().notNull(),
	user_id: integer()
		.notNull()
		.references(() => users.id, { onDelete: "cascade" }),
	// we cache user role here for easier permission checking without having to join the users table, and we will check the role in users table on every update to make sure it's still valid
	user_role: text({
		enum: UserAccountSettings.Roles,
	}).notNull(),
	description: text().notNull(),
	created_at: SQLUtils.getCreatedAtColumn(),
	expires_at: integer(),
});

/**
 * Publishers (Organizations/Groups) that own and manage packages
 * @deprecated Use DB.Tables.publishers to access this table.
 */
export const publishers = sqliteTable("publishers", {
	id: integer().primaryKey({ autoIncrement: true }),

	name: text().notNull().unique(), // URL-safe name like "microsoft", "mozilla-foundation"
	display_name: text().notNull(),
	description: text().notNull(),
	homepage_url: text().notNull(),

	// db query to delete user while owning should fail
	// user has to transfer ownership first or delete before deleting their account
	owner_user_id: integer()
		.notNull()
		.references(() => users.id, { onDelete: "restrict" }),
	created_at: SQLUtils.getCreatedAtColumn(),

	maintainer_contact_name: text().notNull(),
	maintainer_contact_email: text().notNull(),

	// set by an admin for official / trusted publishers
	verified_at: integer(),
});

/**
 * @deprecated Use DB.Tables.publisherMembers to access this table.
 */
export const publisherMembers = sqliteTable(
	"publisher_members",
	{
		id: integer().primaryKey({ autoIncrement: true }),

		// Publisher id
		publisher_id: integer()
			.notNull()
			.references(() => publishers.id, { onDelete: "cascade" }),

		user_id: integer()
			.notNull()
			.references(() => users.id, { onDelete: "cascade" }),

		role: text({
			enum: PermissionHelper.OrgRolesAsTuple,
		}).notNull(),

		// is this membership hidden publicly
		is_publicly_hidden: integer({ mode: "boolean" }).notNull().default(sql`0`),

		added_at: SQLUtils.getCreatedAtColumn(),
	},
	(table) => [unique().on(table.user_id, table.publisher_id)],
);

/**
 * Role assignments link users to roles at different scopes. currently only package-level roles are supported, but in the future we will add support for group-level and publisher-level roles as well.
 * if no role assignment exists for a user at the package level, we will check for a role assignment at publisher level
 * Scope can be publisher-level, group-level, or package-level
 * the specified role of the assignment have to be higher than the role in the parent scope (or publisher base role if no parent group)
 * @deprecated Use DB.Tables.roleAssignments to access this table.
 */
export const roleAssignments = sqliteTable(
	"role_assignments",
	{
		id: integer().primaryKey({ autoIncrement: true }),

		package_id: integer()
			.notNull()
			.references(() => packages.id, { onDelete: "cascade" }),

		user_id: integer()
			.notNull()
			.references(() => users.id, { onDelete: "cascade" }),

		role: text({
			enum: PermissionHelper.OrgRolesAsTuple,
		}).notNull(),

		created_at: SQLUtils.getCreatedAtColumn(),
	},
	(table) => [unique().on(table.user_id, table.package_id)],
);

/**
 * For now package names are allowed to include dots for logical namspacing: name: [...groups.]pkgname, fullname: publisher.[...groups.]pkgname
 * but we will add real grouping later.
 * @deprecated Use DB.Tables.packages to access this table.
 */
export const packages = sqliteTable(
	"packages",
	{
		id: integer().primaryKey({ autoIncrement: true }),

		publisher_id: integer()
			.notNull()
			.references(() => publishers.id, { onDelete: "cascade" }),

		name: text().notNull(), // URL-safe name like "vscode" (not unique, only unique within publisher/group)
		// fullname: text().notNull().unique(), // Full hierarchical name: publisher.[...groups].pkgname or publisher.pkgname

		// optional top level alias like vscode -> microsoft.vscode
		// alias works by using meta packages that point to the real package
		// for now a package can only have one alias, but in the future we might want to support multiple aliases for the same package
		top_level_alias: text().unique(),

		display_name: text().notNull(),
		description: text().notNull(),
		homepage_url: text().notNull(),

		flags: text({ mode: "json" }).$type<PackageModel.PackageFlags>().notNull().default(sql`'[]'`),
		// reason for the HIDDEN / DEPRECATED flags: for site staff, public only on deprecated packages
		moderation_note: text(),

		// Requires patching may be controlled by a flag in the flags array in the future.
		requires_patching: integer({ mode: "boolean" }).notNull().default(sql`0`),

		created_at: SQLUtils.getCreatedAtColumn(),

		// version strings of version + leios patch if exists
		latest_stable_release: text({ mode: "json" })
			.notNull()
			.$type<{
				amd64: string | null;
				arm64: string | null;
			}>()
			.default(sql`'{"amd64": null, "arm64": null}'`),

		latest_testing_release: text({ mode: "json" })
			.notNull()
			.$type<{
				amd64: string | null;
				arm64: string | null;
			}>()
			.default(sql`'{"amd64": null, "arm64": null}'`),
	},
	(table) => [
		unique("packages_publisher_id_name_unique").on(table.publisher_id, table.name),
		index("packages_publisher_id_idx").on(table.publisher_id),
	],
);

/**
 * @deprecated Use DB.Tables.packageReleases to access this table.
 */
export const packageReleases = sqliteTable(
	"package_releases",
	{
		id: integer().primaryKey({ autoIncrement: true }),
		package_id: integer()
			.notNull()
			.references(() => packages.id),
		version_with_leios_patch: text().notNull(),

		// architecture: text({ enum: ['amd64', 'arm64'] }).notNull(),
		//architectures: text({ mode: "json" }).$type<("amd64" | "arm64")[]>().notNull(),
		architectures: text({ mode: "json" })
			.notNull()
			.$type<{
				amd64: boolean;
				arm64: boolean;
				is_all: boolean;
			}>()
			.default(sql`'{"amd64": false, "arm64": false, "is_all": false}'`),

		created_at: SQLUtils.getCreatedAtColumn(),
		changelog: text().notNull(),
	},
	(table) => [
		unique("package_releases_pkg_version_unique").on(
			table.package_id,
			table.version_with_leios_patch,
		),
	],
);

export const packagesFullView = sqliteView("packages_full_view").as((db) => {
	return db
		.select({
			id: packages.id,

			publisher_id: packages.publisher_id,

			name: packages.name,
			fullname: sql<string>`${publishers.name} || '.' || ${packages.name}`.as("fullname"),

			top_level_alias: packages.top_level_alias,

			display_name: packages.display_name,
			description: packages.description,
			homepage_url: packages.homepage_url,

			flags: packages.flags,
			moderation_note: packages.moderation_note,
			requires_patching: packages.requires_patching,

			created_at: packages.created_at,
			last_release_at: sql<
				number | null
			>`(select max(${packageReleases.created_at}) from ${packageReleases} where ${packageReleases.package_id} = ${packages.id})`.as(
				"last_release_at",
			),

			publisher_display_name: sql<string>`${publishers.display_name}`.as("publisher_display_name"),
			publisher_verified_at: sql<number | null>`${publishers.verified_at}`.as("publisher_verified_at"),

			latest_stable_release: packages.latest_stable_release,
			latest_testing_release: packages.latest_testing_release,
		})
		.from(packages)
		.leftJoin(publishers, eq(packages.publisher_id, publishers.id));
});

/**
 * @deprecated Use DB.Tables.stablePromotionRequests to access this table.
 */
export const stablePromotionRequests = sqliteTable(
	"stable_promotion_requests",
	{
		id: integer().primaryKey({ autoIncrement: true }),
		package_id: integer()
			.notNull()
			.references(() => packages.id),
		package_release_id: integer()
			.unique()
			.notNull()
			.references(() => packageReleases.id),
		// queued = approved and waiting for an OS release; see StablePromotionSettings.Statuses
		status: text({ enum: StablePromotionSettings.Statuses }).default("pending").notNull(),
		created_at: SQLUtils.getCreatedAtColumn(),

		// No foreign keys on the columns below: SQLite's ALTER TABLE ADD COLUMN, which added them,
		// drops drizzle's ON DELETE clause, and a plain reference would block deleting the user.
		// Readers left-join them, so an id of a deleted user reads as "no user".
		requested_by_user_id: integer(),
		status_changed_at: integer(),
		status_changed_by_user_id: integer(),
		// the OS release that moved this release into stable (status `released`)
		os_release_id: integer(),
	},
	(table) => [index("stable_promotion_requests_status_idx").on(table.status)],
);

/**
 * The conversation on a stable promotion request: comments by the publisher's members and the
 * reviewers, plus one entry per status change.
 * @deprecated Use DB.Tables.stablePromotionRequestMessages to access this table.
 */
export const stablePromotionRequestMessages = sqliteTable(
	"stable_promotion_request_messages",
	{
		id: integer().primaryKey({ autoIncrement: true }),
		request_id: integer()
			.notNull()
			.references(() => stablePromotionRequests.id, { onDelete: "cascade" }),
		// null after the author's account was deleted
		author_user_id: integer().references(() => users.id, { onDelete: "set null" }),
		kind: text({ enum: StablePromotionSettings.MessageKinds }).notNull().default("comment"),
		// the new status, for `status_change` messages
		status: text({ enum: StablePromotionSettings.Statuses }),
		// Markdown; may be empty for a status change without a comment
		body: text().notNull().default(""),
		created_at: SQLUtils.getCreatedAtColumn(),
	},
	(table) => [index("stable_promotion_request_messages_request_idx").on(table.request_id)],
);

/**
 * @deprecated Use DB.Models.os_releases to access this table.
 */
export const os_releases = sqliteTable("os_releases", {
	id: integer().primaryKey({ autoIncrement: true }),
	// YYYY.MM.(release_this_month) format
	version: text().notNull().unique(),
	changelog: text().notNull(),
	created_at: SQLUtils.getCreatedAtColumn(),
	taskID: integer()
		.notNull()
		.references(() => scheduled_tasks.id),
	// published_at: integer().references(() => scheduled_tasks.finished_at),
});

/**
 * The package releases an OS release moves into stable. Name and version are copied so the list
 * survives deleting the package or release.
 * @deprecated Use DB.Tables.osReleasePackages to access this table.
 */
export const osReleasePackages = sqliteTable(
	"os_release_packages",
	{
		id: integer().primaryKey({ autoIncrement: true }),
		os_release_id: integer()
			.notNull()
			.references(() => os_releases.id, { onDelete: "cascade" }),
		package_release_id: integer().references(() => packageReleases.id, { onDelete: "set null" }),
		package_fullname: text().notNull(),
		version_with_leios_patch: text().notNull(),
	},
	(table) => [index("os_release_packages_os_release_idx").on(table.os_release_id)],
);

/**
 * @deprecated Use DB.Tables.scheduled_tasks to access this table.
 */
export const scheduled_tasks = sqliteTable("scheduled_tasks", {
	id: integer().primaryKey({ autoIncrement: true }),
	function: text().notNull(),
	created_by_user_id: integer().references(() => users.id),
	args: text({ mode: "json" }).$type<Record<string, any>>().notNull(),
	autoDelete: integer({ mode: "boolean" }).notNull().default(sql`0`),
	storeLogs: integer({ mode: "boolean" }).notNull().default(sql`0`),
	status: text({ enum: ["pending", "running", "paused", "failed", "completed"] })
		.notNull()
		.default("pending"),
	created_at: integer().notNull(),
	finished_at: integer(),
	result: text({ mode: "json" }).$type<Record<string, any>>(),
	message: text(),
});

/**
 * @deprecated Use DB.Models.scheduled_tasks_paused_state to access this table.
 */
export const scheduled_tasks_paused_state = sqliteTable("scheduled_tasks_paused_state", {
	task_id: integer()
		.primaryKey()
		.references(() => scheduled_tasks.id, { onDelete: "cascade" }),
	next_step_to_execute: integer().notNull(),
	data: text({ mode: "json" }).$type<TaskHandler.TempPausedTaskState["data"]>().notNull(),
});

/**
 * @deprecated Use DB.Tables.tmp_data to access this table.
 */
export const metadata = sqliteTable("metadata", {
	key: text().primaryKey(),
	data: text({ mode: "json" }).$type<Record<string, any> | Array<any>>().notNull(),
});

/**
 * Who did what to which resource — written by admin and publisher-management actions.
 * @deprecated Use DB.Tables.auditLog to access this table.
 */
export const auditLog = sqliteTable(
	"audit_log",
	{
		id: integer().primaryKey({ autoIncrement: true }),
		// null for system actions and after the actor's account was deleted
		actor_user_id: integer().references(() => users.id, { onDelete: "set null" }),
		// dotted verb, e.g. "user.suspend", "package.flags_update"
		action: text().notNull(),
		target_type: text({ enum: ModerationSettings.AuditTargetTypes }).notNull(),
		target_id: text(),
		// readable name of the target at the time of the action, kept when the target is deleted
		target_label: text(),
		metadata: text({ mode: "json" }).$type<Record<string, unknown>>().notNull().default(sql`'{}'`),
		created_at: SQLUtils.getCreatedAtColumn(),
	},
	(table) => [
		index("audit_log_created_at_idx").on(table.created_at),
		index("audit_log_target_idx").on(table.target_type, table.target_id),
	],
);

/**
 * User reports about packages and publishers, worked through by admins.
 * @deprecated Use DB.Tables.reports to access this table.
 */
export const reports = sqliteTable(
	"reports",
	{
		id: integer().primaryKey({ autoIncrement: true }),
		reporter_user_id: integer().references(() => users.id, { onDelete: "set null" }),

		target_type: text({ enum: ModerationSettings.ReportTargetTypes }).notNull(),
		// package or publisher id; not a foreign key because the target type varies
		target_id: integer().notNull(),
		// package fullname / publisher name at report time, kept when the target is deleted
		target_label: text().notNull(),

		reason: text({ enum: ModerationSettings.ReportReasons }).notNull(),
		details: text().notNull().default(""),

		status: text({ enum: ModerationSettings.ReportStatuses }).notNull().default("open"),
		resolution_note: text(),
		resolved_by_user_id: integer().references(() => users.id, { onDelete: "set null" }),
		resolved_at: integer(),

		created_at: SQLUtils.getCreatedAtColumn(),
	},
	(table) => [index("reports_status_idx").on(table.status)],
);
