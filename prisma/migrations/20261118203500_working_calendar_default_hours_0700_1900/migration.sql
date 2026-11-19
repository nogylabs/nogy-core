-- Fresh installs / column defaults only. Existing WorkingCalendar rows are unchanged.
ALTER TABLE "WorkingCalendar" ALTER COLUMN "workStartTime" SET DEFAULT '07:00';
ALTER TABLE "WorkingCalendar" ALTER COLUMN "workEndTime" SET DEFAULT '19:00';
