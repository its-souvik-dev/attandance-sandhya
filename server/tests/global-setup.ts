import pg from "pg";
import { migrateDatabase } from "../src/migrate.js";
import { ADMIN_URL, TEST_URL } from "./database.js";

export default async function setup() {
  const client = new pg.Client(ADMIN_URL);
  await client.connect();
  await client.query("drop database if exists attendance_test with (force)");
  await client.query("create database attendance_test");
  await client.end();
  await migrateDatabase(TEST_URL);
}
