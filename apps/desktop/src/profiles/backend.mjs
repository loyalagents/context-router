// Only dependency-free leaves enter the private profile build.
export {
  SQLITE_SCHEMA,
  SQLITE_EXPECTED_SCHEMA,
  normalizeSchemaSql,
} from "../../../backend/src/infrastructure/storage/sqlite/sqlite-schema.ts";
export { previewReadOnly } from "../../../backend/src/modules/permission-grant/grant-decision.ts";
