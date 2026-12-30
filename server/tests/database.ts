/** Tests use their own database on the local PostgreSQL, never the development one. */
const base = process.env.TEST_DATABASE_SERVER ?? "postgres://attendance:local-development-only@127.0.0.1:5433";
export const TEST_STORAGE = { S3_ENDPOINT: "http://localhost:7070", S3_BUCKET: "attendance-test", S3_ACCESS_KEY_ID: "local-access", S3_SECRET_ACCESS_KEY: "local-development-only" };
export const ADMIN_URL = `${base}/postgres`;
export const TEST_URL = `${base}/attendance_test`;
