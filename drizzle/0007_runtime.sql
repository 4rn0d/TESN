CREATE TABLE `job_run` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`job` text NOT NULL,
	`started_at` text NOT NULL,
	`finished_at` text NOT NULL,
	`ok` integer NOT NULL,
	`message` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `live_end` (
	`key` text PRIMARY KEY NOT NULL,
	`live_key` text NOT NULL,
	`ended_at` text NOT NULL,
	`planned_end` text NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL
);
--> statement-breakpoint
CREATE TABLE `render_channel` (
	`number` text PRIMARY KEY NOT NULL,
	`last_fetch_at` text NOT NULL,
	`last_version` text NOT NULL,
	`last_from` text NOT NULL,
	`last_to` text NOT NULL,
	`last_steps` integer NOT NULL,
	`live_signature` text NOT NULL,
	`last_reset_at` text,
	`last_reset_reason` text,
	`last_reset_result` text
);
