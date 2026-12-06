ALTER TABLE `pool` ADD `note` text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE `pool` ADD `shared` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `render_channel` ADD `pool_status` text;