# College Student Information System

College student information system built with Express and MySQL. It organizes student records by department, tracks daily attendance, and uses JWT authentication with admin/user roles. The OpenAPI contract is `openapi.yaml`; the local Swagger UI loads that file directly.

## Requirements

- Node.js 20 LTS or 22 and newer
- MySQL 8.0 or newer, running locally or reachable from this machine

## Setup

1. Install the Node dependencies:

   ```bash
   npm install
   ```

2. Copy `.env.example` to `.env` and set the MySQL values. The MySQL account needs permission to create the database and tables.

3. Set `JWT_SECRET` to a random secret of at least 32 bytes. Set `BOOTSTRAP_ADMIN_NAME`, `BOOTSTRAP_ADMIN_EMAIL`, and `BOOTSTRAP_ADMIN_PASSWORD` (at least 12 characters) to create the first administrator. The bootstrap account is created once; its password is stored as a bcrypt hash. Keep `.env` private and out of source control.

4. Start the API:

   ```bash
   npm run dev
   ```

At startup the app connects to MySQL, runs `SELECT 1`, creates missing tables, and migrates existing student rows into a default `General` department with generated `LEGACY-<id>` admission numbers. Existing student data is retained. The API listens on port 3001 by default.

New registrations always receive the `user` role. An admin can grant admin access from `PATCH /users/{id}`. Student list/detail requests require a valid login. Student creation, update, and deletion, as well as user management, require an admin account.

## Local documentation and connection check

- Dashboard: http://localhost:3001/
- Swagger UI: http://localhost:3001/api-docs
- OpenAPI YAML: http://localhost:3001/openapi.yaml
- MySQL connection test: run `npm run db:test`; it checks connectivity and prepares the database and tables. `npm start` performs the same readiness check before listening.

The staff dashboard includes student search and profile management, teachers, courses, student fees and payments, exams and results, notifications, account settings, department and section administration, daily attendance marking, timetable management, staff leave requests, low-attendance reports, CSV import/export for Excel, and an admin audit log. Admins can upload or replace a JPG, PNG, or WebP student photo (up to 2 MB) from the student form; authenticated staff can view it in the student profile. Staff can request leave; admins manage campus records and review leave requests. Use the CSV template button for imports; the `departmentCode` column accepts the department code or name and `section` accepts the section name. Valid rows are imported and invalid rows are returned with their spreadsheet row numbers.

## API endpoints

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/students` | List students |
| GET | `/students/{id}` | Read one student |
| POST | `/students` | Create a student profile |
| PUT | `/students/{id}` | Update supplied profile fields |
| DELETE | `/students/{id}` | Archive a student as withdrawn; keeps attendance history |
| GET / POST / DELETE | `/teachers` | List, add, or remove teacher records (admin to change) |
| GET / POST / DELETE | `/courses` | List, add, or remove department courses (admin to change) |
| GET / POST / PATCH | `/fees` | List student fees, add a fee, or update amount paid (admin to change) |
| GET / POST | `/exams` | List exams / add an exam (admin to add) |
| GET / PUT | `/results` | List results / record or update student marks (admin to update) |
| GET / POST / PATCH | `/notifications` | List announcements, publish one, or mark it read |
| GET / PUT | `/settings` | Read or save personal workspace settings |
| GET / POST | `/departments` | List departments / add a department (admin to add) |
| PATCH / DELETE | `/departments/{id}` | Edit / deactivate a department (admin only) |
| GET / POST | `/departments/{id}/sections` | List / add sections within a department (admin to add) |
| POST | `/students/import` | Import up to 1,000 validated student rows (admin only) |
| GET | `/attendance` | Get a date and department attendance roster |
| POST | `/attendance` or `/attendance/bulk` | Mark or update daily attendance (admin only) |
| GET | `/attendance/summary` | Get present, absent, late, excused counts and rate |
| GET | `/attendance/student/{studentId}` | Read a student's attendance history |
| PATCH / DELETE | `/attendance/{id}` | Correct or delete an attendance record (admin only) |
| GET / POST | `/timetable` | List timetable entries / add one with a custom instructor name (admin to add) |
| DELETE | `/timetable/{id}` | Delete a timetable entry (admin only) |
| GET / POST | `/staff/leaves` | List own or all staff leave requests / submit a request |
| PATCH | `/staff/leaves/{id}` | Approve or reject a leave request (admin only) |
| GET | `/reports/attendance-low` | Find students below an attendance threshold |
| GET | `/audit-logs` | Review staff changes to college records (admin only) |
| POST | `/auth/register` | Create a user account (always starts as `user`) |
| POST | `/auth/login` | Log in and receive a one-hour JWT |
| GET | `/auth/me` | Get the current account |
| POST | `/auth/change-password` | Change password and invalidate existing tokens |
| GET | `/users` | List accounts (admin only; never returns hashes) |
| PATCH | `/users/{id}` | Change user details, role, or active state (admin only) |
| DELETE | `/users/{id}` | Deactivate a user (admin only; soft delete) |

Send the token on protected requests as `Authorization: Bearer <token>`. Passwords must be 12 or more characters (maximum 72 UTF-8 bytes) and are stored with bcrypt. Login and registration are rate limited. An inactive account cannot use existing tokens, and the final active admin cannot be deactivated or demoted.

The database seeds CSE, IT, EEE, ECE, Mechanical, Civil, AIDS, AIML, CSBS, Medical Engineering, and MBA departments. Admins can add department-specific sections such as A, B, or C; students can then be assigned to a section from that department. Each student profile stores name, unique admission and roll numbers, department and section, date of birth or age, height in centimeters, weight in kilograms, gender, blood group, email, phone, current and permanent addresses, guardian and emergency contact details, course/program, year, semester, enrollment date, hostel or commute mode (`hostel`, `day_scholar`, or `college_bus`), and status. The database derives age from date of birth when provided. Admission numbers and non-empty roll numbers and student emails are unique. Attendance statuses are `present`, `absent`, `late`, and `excused`, with one record per student per day. Excused records are excluded from the attendance-rate denominator. Student archival preserves attendance history; departments are deactivated rather than physically deleted.

Student IDs must be positive integers. Names and courses are non-empty strings up to 120 characters; age must be an integer from 1 through 120. The API uses parameterized SQL statements. Common errors return JSON with a `message` and HTTP 400, 401, 403, 404, or 409; unexpected errors return a generic 500 response.

Example create request:

```bash
curl -X POST http://localhost:3001/auth/login \
  -H "Content-Type: application/json" \
  -d '{"email":"admin@example.local","password":"<bootstrap admin password from .env>"}'
```

Use the returned token as `Authorization: Bearer <token>` when calling student endpoints. The initial admin email and password are the bootstrap values in your local `.env`.

## Integration tests

Set up `.env` and ensure MySQL is running, then run:

```bash
npm test
```

The integration test exercises OpenAPI and Swagger UI, registration/login, role restrictions, department sections, timetable, staff leave approvals, student CSV import, low-attendance reports, audit logging, student profiles, attendance, and validation. It creates and cleans its own test records. If MySQL is unavailable, Node reports the integration test as skipped with a setup hint.
