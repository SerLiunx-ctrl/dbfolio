<p align="center">
  <img src="public/app-icon.svg" alt="DBFolio icon" width="80" />
</p>

# DBFolio

[简体中文](README.md) · [English](README.en.md)

DBFolio is a desktop database workbench for Windows and macOS. It manages connections, SQL, data and table structures, database comparison and synchronization, and result exploration and export.

DBFolio supports English and Simplified Chinese. It follows your system language by default. Choose **File → Preferences → Appearance → Language** and reopen the app to apply the change. On macOS, open Preferences from the DBFolio menu. Visit the [English website](https://db.serliunx.com/en.html) or [Chinese website](https://db.serliunx.com/?lang=zh-CN).

Built with **Tauri 2, React, TypeScript, and Rust**, it supports **MySQL, MariaDB, PostgreSQL, SQLite, Dameng DM8, Redis, MongoDB, Kafka, RabbitMQ, and RocketMQ** and is released under the **MIT License**.

> DBFolio is under active development. The engines share interaction patterns, with different operations and levels of coverage. Read the [capabilities and limitations](#support) before writing, synchronizing, or exporting important data.

> The Task Center tracks background work such as imports, exports, synchronization, data generation, and AI jobs. Ordinary queries show results and cancellation controls in their query tab. Index and foreign-key metadata use type-aware colors, and DDL uses the same SQL highlighting as the query editor.

**Contents**

[Why DBFolio](#why) · [Screenshots](#screenshots) · [Features](#features) · [Support](#support) · [Quick start](#quick-start) · [Development](#development) · [Local data](#local-data) · [Project layout](#project-structure) · [Contributing](#contributing) · [License](#license)

<a id="why"></a>
## Why DBFolio

- **One workspace for daily database work:** Sessions, the object browser, queries, table data, schemas, analysis, synchronization, and background progress share a tabbed workspace.
- **Inspect changes before writing:** Grid edits are staged. Before submission, you can inspect row-level differences and SQL, then choose which rows to submit. Schema changes and synchronization also show a plan first.
- **Safer environment switching:** Group and copy sessions, mark environments, and keep production sessions read-only by default. MySQL sessions can restrict which databases this client displays and operates on.
- **Local-first operation:** No account or companion server is required. AI is optional and uses a service that you configure.
- **Compact desktop UI:** Light, dark, and OLED themes, accent colors, layout and motion settings, plus keyboard shortcuts for common actions.

<a id="screenshots"></a>
## Screenshots

### Table structure

Double-click a cell to edit a field in place. Structure, indexes, foreign keys, and DDL live in the table tab; changes are staged until saved.

![DBFolio table structure and field editing](https://raw.githubusercontent.com/SerLiunx-ctrl/dbfolio/v1.0.0-alpha.74/docs/screenshots/table-structure.png)

### Table data

The compact grid shows column types and supports pagination, filters, and row changes that can be reviewed before submission. Filter conditions can be enabled or disabled individually without deleting them, and presets retain their enabled states.

![DBFolio table data browser](https://raw.githubusercontent.com/SerLiunx-ctrl/dbfolio/v1.0.0-alpha.74/docs/screenshots/table-data.png)

### SQL editor

The editor provides syntax highlighting, selected-SQL execution, formatting, and optional AI assistance. The screenshot shows actions for a SQL selection.

![DBFolio SQL editor](https://raw.githubusercontent.com/SerLiunx-ctrl/dbfolio/v1.0.0-alpha.74/docs/screenshots/sql-editor.png)

### MongoDB documents

Filter, projection, and sort controls sit above the document list, with details on the right. Credential contents in this screenshot were replaced with sample data.

![DBFolio MongoDB document browser](https://raw.githubusercontent.com/SerLiunx-ctrl/dbfolio/v1.0.0-alpha.74/docs/screenshots/mongodb-documents.png)

### Redis overview

Server, client, memory, and other Redis metrics are grouped for scanning. Switch logical databases and browse keys from the sidebar.

![DBFolio Redis server overview](https://raw.githubusercontent.com/SerLiunx-ctrl/dbfolio/v1.0.0-alpha.74/docs/screenshots/redis-overview.png)

<a id="features"></a>
## Features

### ER diagrams

AI can suggest potential business relationships from selected schema metadata. Review column pairs, model-assessed confidence and rationale; adoption revalidates the schema and creates local annotations without reading rows or creating foreign keys.

Open shared MySQL, PostgreSQL, SQLite, and DM8 diagrams from database overviews/context menus or the table toolbar. Drag, zoom, search, jump to structure columns, annotate business relations, save layouts, and export SVG, PNG, or Mermaid. Large catalogs load metadata by selected scope; partial diagrams do not guarantee complete incoming relationships. Annotations do not create database foreign keys. See the [diagram guide (Chinese)](https://github.com/SerLiunx-ctrl/dbfolio/blob/v1.0.0-alpha.74/docs/er.md).

### Session management

- Organize connections in groups, mark environments, duplicate sessions, and save favorites.
- Drop a SQLite database file onto the window or the new-session form to prefill the engine, path, and session name. Save to create the session; the original file is neither copied nor modified. One file is accepted at a time, including SQLite files without an extension. Duplicate suggested names receive a numeric suffix, while manually entered names are preserved.
- Use single-hop SSH, host fingerprint confirmation, TLS certificate and server-name verification, separate connection and query timeouts, and phased connection diagnostics.
- Reorder tabs by dragging, show tabs on multiple rows, reopen recently closed tabs, customize the workspace, use Quick Open, or enter focus mode.
- Production-marked sessions start read-only; turning that off requires confirmation. MySQL sessions can limit visible databases, subject to server permissions and the configured scope.
- Preferences show local storage use and history counts, and allow history limits, cleanup, and local database compaction.

### SSH, TLS, and connection diagnostics

Open **Connection security and timeouts** while creating or editing a session:

1. Enter the database address as reachable from the SSH host, then provide SSH host, user, and password or private-key path. Compare the retrieved SHA-256 fingerprint with the one supplied by your administrator before trusting it. Changing the host or port clears trust; a mismatch blocks the connection.
2. For MySQL/PostgreSQL, choose an SSL mode: `prefer` may fall back to plaintext, `require` enforces encryption, `verify-ca` checks the certificate chain, and `verify-full` also checks the database server name. Database identity is still checked through an SSH tunnel.
3. Redis/MongoDB single-host TLS verifies the certificate chain and server name, with optional CA and client PEM files. MongoDB URI/SRV connections are direct; client authentication needs a combined certificate-and-key PEM with the separate key field empty. SSH uses single-host mode rather than discovering an entire replica set.
4. Connection timeout defaults to 15 seconds (range 1–120), and query wait timeout to 60 seconds (range 1–3600). A client timeout does **not** mean the server rolled back a statement or that it is safe to retry automatically. Bulk jobs have their own cancellation and timeout behavior.
5. Inspect timing and results by diagnostic phase. Access to a default database does not imply permission for every object or write operation.

SSH passwords and private-key passphrases are stored in Windows Credential Manager or macOS Keychain. Leaving a field blank when editing retains its existing value. Use the corresponding option to clear it. The configuration database stores paths and fingerprints, so key and certificate files must remain readable at their original paths. Multi-hop SSH, proxy chains, and SSH agent are not supported yet. See the [R04 verification record](https://github.com/SerLiunx-ctrl/dbfolio/blob/v1.0.0-alpha.74/docs/verification/r04.md).

### Creating relational tables

Choose **New Table** from a database's context menu to open a dedicated **New Table*** tab. Enter the name, comment, and supported table options on the Info page. Add and edit columns in place on Structure; stage indexes and foreign keys in their own pages; inspect the generated SQL on DDL. Saving creates the table and turns the draft tab into its normal table view, including Data. Failed saves retain the draft. MySQL, PostgreSQL, SQLite, and DM8 are supported. Unsaved drafts can be discarded, and closing one prompts for handling.

### Queries and data editing

- The SQL editor has highlighting, formatting, table/column completion, current-statement or selection execution, results, history, and execution plans.
- Open and save SQL files and keep local drafts. MySQL, PostgreSQL, SQLite, and DM8 query tabs support manual transactions for supported single statements and DML.
- Select multiple MySQL statements to execute them sequentially on an isolated connection. Fixed SQL strings and current-database metadata `IF(EXISTS(...), SQL, SQL)` migration patterns are supported with all branches checked before execution. Errors stop remaining statements; completed writes/DDL are not automatically rolled back. Script results show only the bounded final result and cannot be paged or re-executed for export. Arbitrary expressions, server settings and transaction control are unsupported.
- Database overviews list tables and views with estimated rows, sizes, engines, and comments. Table data supports pagination, sorting, and combined filters. The maximum page size is configurable from 1 to 5,000 rows (default 200); suggested filter values come only from **currently loaded rows**.
- Add, change, or delete grid rows, review the before/after values and SQL, then submit selected staged rows. Tables without a primary key allow insertion; existing rows that cannot be located reliably remain read-only.
- Views have distinct workspace icons and show applicable information, read-only result columns, and DDL. Ordinary views hide indexes, foreign keys, and grid writes. Right-aligned database-row buttons toggle views, refresh objects, and open queries. Visibility is saved per session/database without closing open tabs.
- Table data and query results can copy INSERT / UPDATE SQL using actual target-table metadata and primary keys. Row copies retain exact types and embedded line breaks, with blank-area menus, duplication, append paste, and explicit cell overwrite. New rows remain staged; see the [copy and paste guide](https://github.com/SerLiunx-ctrl/dbfolio/blob/v1.0.0-alpha.74/docs/grid-clipboard.md) (Chinese).
- Table data and query results provide a cell inspector docked at the bottom or right, plus column search, visibility, pinning, reordering, and saved layouts. Inspector edits join the same staged changes; copy and paste follow the visible column order.
- Inspect table information, columns, indexes, foreign keys, and DDL. MySQL, PostgreSQL, SQLite, and DM8 share double-click inline editing and Save/Discard behavior for column names, types, length/set, nullability, and defaults. Comments, auto-increment, unsigned values, and `ON UPDATE` follow engine capabilities. SQLite uses transactional table rebuilding when needed, preserving dependencies and rolling back on failure. MySQL table properties offer server-supported engine, charset, and collation choices.
- Recognizable Base64 bitmap strings may show a thumbnail; open the full image or source text, switch to native size, or export the original bytes. Truncated values are fetched again only within a bounded primary-key-based table-data flow. Unrecognized, unreadable, or oversized values remain text. See [image-preview limits](https://github.com/SerLiunx-ctrl/dbfolio/blob/v1.0.0-alpha.74/docs/verification/base64-images-alpha5.md).
- Save a snapshot of the current result for comparison with a later result. Configure business relationships between fields to jump to related records.

- Adding a column uses the same inline draft and Save/Discard flow, including length/precision/set values, defaults, comments, engine-supported unsigned/identity/ON UPDATE attributes, and an optional regular or unique index. SQLite ADD COLUMN excludes primary keys, auto-increment, and dynamic timestamp defaults.

### Data and schema synchronization

- Choose source and target sessions, databases, and tables in a dedicated tab; compare schema and data separately, then review the plan before execution.
- MySQL schema synchronization can select column, index, foreign-key, and some table-property differences; it checks the target schema again before applying changes. PostgreSQL and SQLite schema coverage is narrower.
- Data synchronization compares primary keys and writes in batches. Source tables can be filtered. Deleting target-only rows is off by default and cannot be combined with a filtered source.
- Supported directions are **MySQL → MySQL**, **PostgreSQL → PostgreSQL**, and **SQLite → SQLite** only. Data writes generate reversal material; **schema synchronization has no automatic rollback**.

### Data analysis

- Create charts from a snapshot of the current query result or write a query in a separate analysis tab. MongoDB aggregation results can also be charted.
- Choose bar, horizontal bar, line, area, pie, donut, scatter, histogram, or metric-card views. Configure categories, values, aggregation, and ordering, then inspect category details.
- Apply business names or column comments, save and rerun plans, and export PNG, chart CSV, or data JSON.

### AI assistance and test data

- Open **AI Database Design** from the workbench or Quick Open. Turn requirements into an editable schema, save the design, inspect its relationships, and export DDL. A MySQL development connection can verify the design in an isolated new database.
- Import the structure of an existing MySQL database to start a design. Review and adopt individual AI suggestions, then compare the resulting draft with the original snapshot to export migration SQL.
- Describe a query in natural language and use `@` to reference tables or columns. Generated SQL is placed in the editor; it is **never executed automatically**.
- AI formatting and optimization can work on a SQL selection, with syntax checks before and after generation. Review every suggestion before use.
- Generate test data using local rules/templates or a configured AI service; preview before export or database insertion.
- AI is optional. Normal database work does not require an AI service.
- Open the Data Dictionary from the database overview, database/table context menus, or table toolbar. Collect selected table/view metadata, search fields, maintain local groups/descriptions, and export Markdown, HTML, or Excel without modifying database comments. See the [Data Dictionary guide (Chinese)](https://github.com/SerLiunx-ctrl/dbfolio/blob/v1.0.0-alpha.74/docs/dictionary.md).
- Manage models in a configuration list with dialog editing, fetched model selection and manual fallback. Configure reasoning effort, temperature, Top P, and an output token cap up to 128000; actual support depends on the provider and model.

### Files and engine-specific tools

- Import CSV/TSV text into relational tables. Export the current or all pages of table/query data as CSV, JSON, or Excel (`.xlsx`).
- MySQL SQL-file import has its own tab with encoding selection, streaming preflight, database-switch/create/drop warnings, statement-by-statement execution, and a local report. It supports `DELIMITER` and stored programs. It stops on errors by default; cancellation takes effect between statements, and disconnected outcomes are marked for verification.
- MySQL SQL export covers tables, views, procedures, functions, triggers, and events. Export structure, data, or both; configure database charset/collation, target mapping, `DEFINER` handling, a single file, split files, or ZIP. Import/export profiles are local and do not store passwords, file contents, or filter values.
- See the [SQL type preservation guide](https://github.com/SerLiunx-ctrl/dbfolio/blob/v1.0.0-alpha.74/docs/sql-export.md) for BIT, floating-point, date, text/binary, and spatial representations and reimport compatibility.
- Manage MySQL views, procedures, functions, and events with search, definition editing, change previews, create/alter/delete operations, dependency hints, view previews, and procedure parameters/results. The event scheduler status is shown.
- A dedicated trigger workspace provides search, highlighted SQL definitions, creation, supported-definition editing, and deletion for MySQL/MariaDB, SQLite, and PostgreSQL, with SQL preview and confirmation. PostgreSQL uses existing trigger functions; complex definitions remain read-only. See the [trigger guide](https://github.com/SerLiunx-ctrl/dbfolio/blob/v1.0.0-alpha.74/docs/triggers.md) for live validation status.
- Redis offers key scanning/search, common value/member editing, TTL, bulk deletion, and a command console.
- MongoDB offers collection/document browsing and editing, collection statistics, indexes, field sampling, read-only aggregation, and Extended JSON array/JSON Lines transfer. Import inserts new documents only.

<a id="support"></a>
## Capabilities and limitations

| Engine | Main capabilities | Current limits |
|---|---|---|
| MySQL | Queries, data/schema editing, analysis, same-engine sync, SQL import/export, five object types | Import/object/full-export flows were tested on MySQL 8.4.6. Stored programs are edited as SQL definitions, not in a visual flow designer. |
| MariaDB | Shared MySQL protocol; queries, data/schema editing, SQL import/export, version-aware types and metadata | Initial verification targets 11.8.9; JSON is a LONGTEXT alias. Special attributes are capability-gated; mixed MySQL/MariaDB sync is rejected. |
| Dameng DM8 | Native connections, schemas/tables/views, queries and manual transactions, data/column/index/foreign-key editing, ER and dictionary | Tested on local 8.1.4.80. DDL can commit implicitly. Initial scope excludes sync, trigger management, data generation, execution plans, and SQL dump generation. SQL script import is supported. [Connection guide (Chinese)](https://github.com/SerLiunx-ctrl/dbfolio/blob/v1.0.0-alpha.74/docs/dameng.md). |
| PostgreSQL | Queries, data/schema editing, analysis, same-engine sync | Some primary-key, index, and foreign-key rebuilds require manual SQL. |
| SQLite | Local database files, queries, data and inline schema editing, analysis, same-engine sync | Column changes on Structure use transactional rebuilding; foreign-key editing, unusual column definitions, and schema-sync rebuilding still need manual handling. |
| Redis | Keys, TTL, command console, test-data generation | Not included in relational schema/data sync. |
| MongoDB | Collections/documents, aggregation, indexes, JSON/JSONL transfer, analysis | Not included in relational sync; import inserts only. |

| Kafka | Topics/partitions, offset/time previews, test publishing, basic management and export | Native protocol; no consumer-group management, business offset commits or transaction-isolation controls in this release. |
| RabbitMQ | VHosts/queues/exchanges, bindings, sampling, test publishing and export | Management API; requeue sampling can affect order and is blocked for read-only sessions. |
| RocketMQ | Topics, routes/stats/consumers, message lookup, text publishing and export | Requires Dashboard 2.x; binary fidelity depends on its response format. Studio 3.x is not supported. |

Kafka, RabbitMQ and RocketMQ have a shared object/message workspace, bounded reads, test publishing, diagnostics and JSON/JSONL export. RabbitMQ sampling requeues messages and requires explicit confirmation. See the [message system guide (Chinese)](https://github.com/SerLiunx-ctrl/dbfolio/blob/v1.0.0-alpha.74/docs/message-queues.md) for endpoints and limitations.

Initial MariaDB support and the local Docker setup are documented in the [compatibility guide (Chinese)](https://github.com/SerLiunx-ctrl/dbfolio/blob/v1.0.0-alpha.74/docs/mariadb.md).

The UI exposes operations according to engine, object type, and read-only state. Keep these boundaries in mind:

- **Client safeguards have a limited scope.** Read-only mode, dangerous-SQL checks, and MySQL database scoping reduce mistakes; they are not a complete SQL sandbox or a replacement for server permissions and backups. Use least-privilege database accounts for production.
- **Review synchronization first.** Data sync skips tables without primary keys. Applied schema DDL is not automatically undone; SQLite schema synchronization does not rebuild tables (the separate Structure editor does). Reversal SQL for data sync is saved under `%APPDATA%\data-workbench\sync-backups\<task-id>` and is not a database backup.
- **Displayed data may be partial.** Overview row counts are metadata estimates. Filter suggestions come from loaded rows, and charts/result comparisons use their current input range. Chart calculations use floating-point approximations, not financial-grade precision.
- **Validate against your server.** Coverage does not imply every server version or configuration has been tested. Try writes, schema changes, and sync in a test environment before using them on important data.

<a id="quick-start"></a>
## Quick start

### Requirements

- Windows 10/11 x64 with Microsoft Edge WebView2 Runtime.
- macOS with a bundle that matches the processor architecture.
- A reachable database server or a local SQLite file.

Download published builds from the repository's **Releases** page, or [build from source](#development). Windows users can run the installer or extract the full portable ZIP before launching `DBFolio.exe`. On macOS, drag the application from the DMG into Applications or extract the full `DBFolio.app` from the ZIP.

### First run

1. Use **File → New Connection**, select an engine, and enter connection details. For SQLite, choose a file or drop it onto the window to prefill a new session.
2. Set the environment and read-only mode. For MySQL, optionally restrict the session to named databases.
3. Test and save the connection. Select a database to inspect its tables and views, open a table, or create a query. Press `Ctrl+Enter` on Windows or `⌘↩` on macOS to run the current statement or selected SQL.
4. After editing table data, review pending row changes and SQL before selecting rows to submit. Deleting a row also requires submission.
5. For charts, plot the current query result or create an analysis. For synchronization, use **Tools → Data Sync**, choose two sessions of the same engine, and verify the plan.

Configure an AI service in **File → Preferences** before using AI generation. Generated SQL needs human review and explicit execution.

DM8 SQL imports share the preflight and report workflow, recognizing DIsql client directives, schema switching, and complete trigger blocks. Query scripts use a dedicated connection. See the [DM8 guide (Chinese)](https://github.com/SerLiunx-ctrl/dbfolio/blob/v1.0.0-alpha.74/docs/dameng.md).

### MySQL SQL files and database objects

1. On a MySQL session, open **File → Import SQL File** (also available on a database's context menu). Choose the target, file, and encoding; run preflight; review scope; confirm; and choose a report directory.
2. Use **File → MySQL Database Objects** or the database context menu to manage views, procedures, functions, and events. Edit one `CREATE` definition and review its diff. Do not include `DELIMITER` or extra statements in an object definition. Triggers have a dedicated workspace, opened through the lightning **Triggers** table action, the database/table context menu, or the matching action in Database Objects.
3. In **Export SQL File**, select a database or objects and their types. For another target database, set the restore mapping. Keeping `DEFINER` requires the target account and privileges. Extract ZIP exports and import split files in numeric order.
4. Profiles are saved locally; recheck the target and object selection when reusing one. Invalid tables or filter columns block export.

SQL-file import is limited to 64 MiB per statement and a 30-minute preflight snapshot. It does not support `SOURCE`, shell commands, client connection switching, or `NO_BACKSLASH_ESCAPES`/`ANSI_QUOTES` modes. Cancellation does not undo applied DDL or committed data; an interrupted connection may leave partial writes, which are not retried automatically. MySQL object replacement can use `DROP + CREATE`, so keep the original definition available. See the [R01–R03 verification record](https://github.com/SerLiunx-ctrl/dbfolio/blob/v1.0.0-alpha.74/docs/verification/r01-r03.md).

Useful shortcuts: `Ctrl+P` for Quick Open and commands, `Ctrl+Enter` to execute SQL, `Ctrl+S` to save the current editor (a SQL file in query tabs), `Ctrl+,` for preferences, and `Ctrl+B` to toggle the session sidebar. Edit, clear, or restore bindings in Preferences → Shortcuts. Bindings work inside DBFolio only; no system-wide hotkeys are registered.

<a id="development"></a>
## Develop from source

### Prerequisites

- Node.js **22.12 or newer** and npm.
- Rust stable and Cargo (currently using MSVC toolchain 1.98.1).
- Visual Studio 2022 Build Tools with **Desktop development with C++** and Windows SDK.
- Microsoft Edge WebView2 Runtime.
- `%USERPROFILE%\.cargo\bin` on `PATH`.

Run commands in PowerShell from the project root. Keep both npm and Cargo lockfiles. The UI uses React, TypeScript, and Fluent UI v9; Tauri 2, Rust, and sqlx implement the desktop/database layers.

### Install and run

```powershell
npm ci
npm run tauri dev
```

The first launch downloads and compiles Rust dependencies and may take some time. `npm run dev` starts only the frontend server; use `npm run tauri dev` for database features.

`src-tauri/vendor/sqlx-mysql` contains a minimal local SQLx 0.8.6 patch that distinguishes `_bin` text from actual binary fields using the server charset ID. Keep it when building; see the [patch notes](src-tauri/vendor/sqlx-mysql/DBFOLIO-PATCH.md).

### Build and check

```powershell
npm run build
cargo check --manifest-path src-tauri/Cargo.toml
cargo test --manifest-path src-tauri/Cargo.toml
```

Tests are grouped under `tests/`; `scripts/` contains build, packaging, and release checks.

```powershell
npm test                                      # 29 logic checks; no database or browser
npm run test:offline                           # 2 in-memory SQLite checks; requires Python 3
npm run test:ui -- --list                      # List on-demand UI checks
npm run test:serve                             # Mock IPC fixtures on 127.0.0.1:1425
# Run in another terminal
npm run test:ui -- dameng-ddl-ui
npm run test:integration -- --list             # List environment-dependent checks
```

Playwright is a dev dependency installed by `npm ci`. UI checks use local Edge by default. Alternatively, run `npx playwright install chromium` and set `DBFOLIO_TEST_BROWSER=chromium`. `PLAYWRIGHT_MODULE` can explicitly select an external installation; `DBFOLIO_PYTHON` selects a Python executable. Each check runs in its own process at the repository root; failures and timeouts return a nonzero exit status.

The UI collection retains reusable acceptance checks. Only task-center layout, DM DDL, grid context menus, and toast lifecycle were sampled during this reorganization; the entire UI collection has not been revalidated. Running all UI checks requires `--all`. Integration checks require explicit names and may need a formal portable build, Rust build artifacts, or test services; they never run with `npm test`. See each script for required configuration: `DBFOLIO_TEST_DM_PASSWORD` for DM, `DBFOLIO_MARIADB_CONNECTION` / `DBFOLIO_MQ_CONNECTION` for connection files, and an explicit MySQL test session or password.

Historical checks are archived locally under ignored `.qa/script-archive/`; current tests do not depend on the archive. Tests requiring an external database need their own test environment. Skipped integration tests do not prove a service has passed validation.

### Build on a Mac

Install the Xcode Command Line Tools, Node.js, and Rust on a Mac with the target architecture. From the project root, run

```sh
npm ci
npm run app:build:macos
```

An Apple Silicon Mac produces an arm64 build, and an Intel Mac produces an x64 build. The DMG, complete `.app` ZIP, and SHA-256 manifest are written to `release/<version>/`. Local test builds use an ad-hoc signature by default.

For distribution, import the Developer ID Application certificate and its private key into the local Keychain. Set `APPLE_SIGNING_IDENTITY` to the full certificate name. For notarization, supply either `APPLE_ID`, `APPLE_PASSWORD` (an app-specific password), and `APPLE_TEAM_ID`, or `APPLE_API_KEY`, `APPLE_API_ISSUER`, and `APPLE_API_KEY_PATH`. Run the same build command with those variables set. The script validates the notarization tickets on both the app and the DMG. Installation, first launch, and desktop interaction still need testing on a Mac with the target architecture.

Supply the production update signing key to also produce the signed macOS update archive. See the [dual-platform release procedure](updates/README.md).

### Build the Windows installer and portable edition

`npm run app:build` uses the native MSVC workflow on Windows. On a Mac with cargo-xwin, the Windows x64 Rust target, LLVM, LLD, NSIS, 7-Zip, and Python 3, the same command cross-builds both Windows artifacts. Verify installation and startup on Windows for cross-built packages.

```powershell
npm run app:build        # Installer + portable folder/ZIP, with LTO
npm run app:portable     # Release portable edition only
npm run app:build:fast   # Development portable folder/ZIP, without LTO
```

The first stable Windows release is `1.0.0`. Release artifacts are stored under `release/<version>/`: an NSIS setup EXE, a complete portable directory, a portable ZIP, and separate setup/portable SHA-256 manifests. Development portable builds use a `portable-fast` suffix and their own manifest. The scripts currently target Windows x64 MSVC.

**DBFolio is not distributed as a single-file EXE.** Frontend resources live in `web/` beside `DBFolio.exe`; keep the whole portable directory together. Startup verifies resource integrity and version consistency. The installer uses NSIS for the current user; the portable ZIP does not bundle WebView2.

For a manual portable update, exit DBFolio and replace the application directory with a complete new version. User sessions and credentials live outside that directory. Signed online updates are available through Help → Check for updates and Preferences → Software updates, with stable/preview channels, optional automatic checks, proxy settings, skipped versions, and download progress in Task Center. Installed builds use NSIS; portable builds replace the complete EXE/web directory after exit and retain the old version and a local configuration snapshot. Stable builds default to the stable channel. Upgrades retain saved preferences. Choose Stable in update settings to receive only stable releases. When upgrading from the alpha.101 portable build, exit DBFolio, extract the complete ZIP into a new directory and launch it under the same Windows account. See the [release procedure](updates/README.md). Windows code signing is separate and is not configured.

<a id="local-data"></a>
## Local data and privacy

| Data | Windows | macOS |
|---|---|---|
| Sessions, query history, and other local settings | `%APPDATA%\data-workbench\app.db` | `~/Library/Application Support/data-workbench/app.db` |
| Application logs | `%APPDATA%\data-workbench\logs` | `~/Library/Application Support/data-workbench/logs` |
| Reversal SQL material from data sync | `%APPDATA%\data-workbench\sync-backups\<task-id>` | `~/Library/Application Support/data-workbench/sync-backups/<task-id>` |
| Database/SSH passwords and private-key passphrases | Windows Credential Manager | macOS Keychain |

- No client account or cloud sync is required. Use Preferences → Configuration migration to move supported sessions and settings. Passwords are excluded and must be entered again.
- The `data-workbench` directory and credential service names remain for compatibility after the DBFolio rename.
- Client-side read-only mode and allowlists do not replace server-side least-privilege access.
- AI prompts may send selected SQL, relevant schemas, errors, or business text to the service you configure. Choose that service and the submitted content accordingly.
- Review generated SQL before execution, particularly writes, object deletion, and index changes.
- Schema DDL is not always reversible. Back up important data before synchronization, imports, and bulk changes. Completed MongoDB imports and batch writes are not undone by later cancellation.
- Charts only cover their input range and use floating-point approximations. Portable program files and local configuration are stored separately.

<a id="project-structure"></a>
## Project layout

```text
src/                  React / TypeScript frontend
  features/           Sessions, queries, sync, analysis, and other features
  stores/             Frontend state
src-tauri/            Rust and Tauri desktop backend
  src/                Database adapters, services, local storage, and IPC
scripts/              Build, packaging, and release checks
tests/                Unit, offline, UI, and integration checks with fixtures
public/               Static assets
docs/                 Design document and feature roadmap
```

The [design document](docs/design.md) records architecture, decisions, and implementation status. Historical plans may appear there, so use its implementation-status section and current code to judge available behavior. The [roadmap](docs/roadmap.md) lists priorities, acceptance criteria, and completion markers; unchecked items are plans, not current features.

### Configuration migration

Open **File → Preferences → Configuration migration** (currently labeled “配置迁移” in the Chinese UI). Select sessions/groups and export preferences, favorite SQL, filter/analysis plans, and business relations to a versioned JSON file. The same workflow covers all five database engines.

Import previews support creating copies, merging missing items while keeping existing local settings, or skipping duplicate sessions and their related plans. Selected preferences overwrite the corresponding local preferences. Close workspace tabs, finish tasks, and disconnect sessions before applying; the interface reloads after a successful import.

Passwords, SSH passphrases, AI keys, certificate contents, database files, and business rows are excluded. SQLite and certificate/key paths must be checked on the destination computer. SQL text, filter values, and analysis parameters remain plain text; review them before sharing. Files are limited to 16 MiB and format version 1. See [R05 verification](https://github.com/SerLiunx-ctrl/dbfolio/blob/v1.0.0-alpha.74/docs/verification/r05.md) for the supported scope.

<a id="contributing"></a>
## Issues and contributions

Issues, feature suggestions, and pull requests are welcome. When reporting a bug, include the app and Windows versions, database engine/version, reproduction steps, and expected versus actual results. **Redact screenshots, logs, and SQL examples** before publishing; do not expose passwords, tokens, credentials, or real business data.

Run checks relevant to your changes before contributing. Feature or behavior changes must update the implementation status and change log in [docs/design.md](docs/design.md); see [AGENTS.md](AGENTS.md) for project rules. Report security vulnerabilities privately to the author below rather than in a public issue.

## Author

- **SerLiunx**
- Email: [root@serliunx.com](mailto:root@serliunx.com)
- Product website: [https://db.serliunx.com](https://db.serliunx.com)

<a id="license"></a>
## License

DBFolio is licensed under the [MIT License](LICENSE). It permits use, copying, modification, distribution, and commercial use, including proprietary derivatives, provided the copyright and license notice is retained. Third-party dependencies retain their own licenses.

Copyright (c) 2026 SerLiunx
