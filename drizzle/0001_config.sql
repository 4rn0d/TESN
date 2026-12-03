CREATE TABLE `anchored_show` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`channel_id` integer NOT NULL,
	`position` integer NOT NULL,
	`pool_key` text NOT NULL,
	`time` text NOT NULL,
	`slides_after_live` integer NOT NULL,
	FOREIGN KEY (`channel_id`) REFERENCES `channel`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `channel` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`position` integer NOT NULL,
	`number` text NOT NULL,
	`name` text NOT NULL,
	`role` text NOT NULL,
	`live_keys` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `channel_number_unique` ON `channel` (`number`);--> statement-breakpoint
CREATE TABLE `daypart` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`channel_id` integer NOT NULL,
	`position` integer NOT NULL,
	`start_hour` integer NOT NULL,
	`end_hour` integer NOT NULL,
	`label` text NOT NULL,
	`pool_key` text NOT NULL,
	`fallback_key` text NOT NULL,
	FOREIGN KEY (`channel_id`) REFERENCES `channel`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `event` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`position` integer NOT NULL,
	`vlr_event_id` integer NOT NULL,
	`title` text NOT NULL,
	`tier` integer NOT NULL,
	`region_rank` integer NOT NULL,
	`active_from` text,
	`active_to` text
);
--> statement-breakpoint
CREATE UNIQUE INDEX `event_vlr_event_id_unique` ON `event` (`vlr_event_id`);--> statement-breakpoint
CREATE TABLE `feed` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`event_id` integer NOT NULL,
	`position` integer NOT NULL,
	`live_key` text NOT NULL,
	`suffix` text DEFAULT '' NOT NULL,
	`channels` text NOT NULL,
	`twitch` text,
	`language` text DEFAULT 'en' NOT NULL,
	`dispatcharr_uuid` text,
	`remote_stream_yaml` text,
	FOREIGN KEY (`event_id`) REFERENCES `event`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `feed_live_key_unique` ON `feed` (`live_key`);--> statement-breakpoint
CREATE TABLE `graphics_preset` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`position` integer NOT NULL,
	`name` text NOT NULL,
	`when` text NOT NULL,
	`elements` text NOT NULL,
	`variables` text NOT NULL,
	`options` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `graphics_preset_name_unique` ON `graphics_preset` (`name`);--> statement-breakpoint
CREATE TABLE `pool` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`channel_id` integer NOT NULL,
	`position` integer NOT NULL,
	`key` text NOT NULL,
	`kind` text NOT NULL,
	`query` text NOT NULL,
	`order` text NOT NULL,
	FOREIGN KEY (`channel_id`) REFERENCES `channel`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `pool_channel_key` ON `pool` (`channel_id`,`key`);