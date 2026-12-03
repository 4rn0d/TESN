CREATE TABLE `vlr_match` (
	`id` text PRIMARY KEY NOT NULL,
	`event_id` integer NOT NULL,
	`timestamp` text,
	`series` text DEFAULT '' NOT NULL,
	`team1` text NOT NULL,
	`team2` text NOT NULL,
	`status` text NOT NULL,
	`listed_at` text NOT NULL,
	`streams` text,
	`best_of` integer,
	`details_at` text,
	`details_error` text
);
