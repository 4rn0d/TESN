CREATE TABLE `broadcast` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`region_key` text,
	`override_id` integer,
	`position` integer NOT NULL,
	`live_key` text NOT NULL,
	`suffix` text DEFAULT '' NOT NULL,
	`channels` text NOT NULL,
	`twitch` text,
	`language` text DEFAULT 'en' NOT NULL,
	`dispatcharr_uuid` text,
	`remote_stream_yaml` text,
	FOREIGN KEY (`override_id`) REFERENCES `event_override`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `broadcast_live_key_unique` ON `broadcast` (`live_key`);--> statement-breakpoint
CREATE TABLE `event_override` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`position` integer NOT NULL,
	`vlr_event_id` integer NOT NULL,
	`ignore` integer NOT NULL,
	`title` text,
	`tier` integer,
	`region` text
);
--> statement-breakpoint
CREATE UNIQUE INDEX `event_override_vlr_event_id_unique` ON `event_override` (`vlr_event_id`);--> statement-breakpoint
CREATE TABLE `vlr_event` (
	`id` integer PRIMARY KEY NOT NULL,
	`title` text NOT NULL,
	`status` text NOT NULL,
	`region_code` text,
	`dates` text,
	`url` text,
	`first_seen` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`last_seen` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL
);
