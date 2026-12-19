CREATE TABLE `accreditations` (
	`agency_id` text PRIMARY KEY NOT NULL,
	`sealed_details` text NOT NULL,
	FOREIGN KEY (`agency_id`) REFERENCES `agencies`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `agencies` (
	`id` text PRIMARY KEY NOT NULL,
	`origins` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `api_keys` (
	`id` text PRIMARY KEY NOT NULL,
	`key_hash` text NOT NULL,
	`agency_id` text NOT NULL,
	`name` text NOT NULL,
	`permissions` text NOT NULL,
	`enabled` integer DEFAULT true NOT NULL,
	FOREIGN KEY (`agency_id`) REFERENCES `agencies`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `api_keys_key_hash_unique` ON `api_keys` (`key_hash`);--> statement-breakpoint
CREATE TABLE `embed_tokens` (
	`token_hash` text PRIMARY KEY NOT NULL,
	`kind` text NOT NULL,
	`api_key_id` text NOT NULL,
	`agency_id` text NOT NULL,
	`origin` text NOT NULL,
	`scope` text NOT NULL,
	`expires_at` integer NOT NULL,
	FOREIGN KEY (`api_key_id`) REFERENCES `api_keys`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`agency_id`) REFERENCES `agencies`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `embed_tokens_expires_at` ON `embed_tokens` (`expires_at`);--> statement-breakpoint
CREATE TABLE `travellers` (
	`agency_id` text NOT NULL,
	`traveller_id` text NOT NULL,
	`full_name` text NOT NULL,
	`passport_number_ending` text NOT NULL,
	`sealed_details` text NOT NULL,
	PRIMARY KEY(`agency_id`, `traveller_id`),
	FOREIGN KEY (`agency_id`) REFERENCES `agencies`(`id`) ON UPDATE no action ON DELETE no action
);
