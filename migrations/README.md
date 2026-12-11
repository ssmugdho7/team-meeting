# Migrations

A fresh install needs only `schema.sql`. It creates the complete, current database in one import.

This project has not published an upgrade path yet. If you run an older development copy and need to upgrade it,
compare its tables with `schema.sql` and add the missing columns and tables by hand. Keep the copy of your data first.
New schema changes will be added here as numbered SQL files, each with a note on what it changes.
