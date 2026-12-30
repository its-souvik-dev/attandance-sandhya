import {
  CreateBucketCommand, DeleteObjectCommand, GetObjectCommand, HeadBucketCommand, PutBucketCorsCommand, PutObjectCommand, S3Client, S3ServiceException,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import type { Config } from "../config/env.js";

const UPLOAD_SECONDS = 180;
const VIEW_SECONDS = 180;

export type Storage = ReturnType<typeof createStorage>;

/** Private S3-compatible storage. Signed links must never be logged. */
export function createStorage(config: Config) {
  const Bucket = config.S3_BUCKET;
  const client = new S3Client({
    endpoint: config.S3_ENDPOINT, region: config.S3_REGION, forcePathStyle: true,
    credentials: { accessKeyId: config.S3_ACCESS_KEY_ID, secretAccessKey: config.S3_SECRET_ACCESS_KEY },
    // R2 does not accept every checksum newer SDKs add on their own.
    requestChecksumCalculation: "WHEN_REQUIRED", responseChecksumValidation: "WHEN_REQUIRED",
  });
  const missing = (error: unknown) => error instanceof S3ServiceException && error.$metadata.httpStatusCode === 404;

  return {
    uploadUrl: (Key: string, ContentType: string, ContentLength: number) =>
      getSignedUrl(client, new PutObjectCommand({ Bucket, Key, ContentType, ContentLength }), { expiresIn: UPLOAD_SECONDS, signableHeaders: new Set(["content-type", "content-length"]) }),
    viewUrl: (Key: string) => getSignedUrl(client, new GetObjectCommand({ Bucket, Key }), { expiresIn: VIEW_SECONDS }),

    /** The object's bytes, null if there is none, or "too-large" without reading it. */
    async read(Key: string, maxBytes: number) {
      try {
        const { Body, ContentLength } = await client.send(new GetObjectCommand({ Bucket, Key }));
        if (!Body || (ContentLength ?? Infinity) > maxBytes) {
          if (Body && "destroy" in Body) Body.destroy();
          return "too-large" as const;
        }
        return Buffer.from(await Body.transformToByteArray());
      } catch (error) {
        if (missing(error)) return null;
        throw error;
      }
    },
    /** Never replaces an object that is already there. */
    async writeOnce(Key: string, Body: Buffer, ContentType: string) {
      try {
        await client.send(new PutObjectCommand({ Bucket, Key, Body, ContentType, IfNoneMatch: "*" }));
      } catch (error) {
        if (!(error instanceof S3ServiceException && error.$metadata.httpStatusCode === 412)) throw error;
      }
    },
    async remove(Key: string) {
      await client.send(new DeleteObjectCommand({ Bucket, Key }));
    },
    /** For local development and tests. The production bucket is created by hand. */
    async setUp(origin: string) {
      await client.send(new HeadBucketCommand({ Bucket })).catch(async (error: unknown) => {
        if (!missing(error)) throw error;
        await client.send(new CreateBucketCommand({ Bucket }));
      });
      await client.send(new PutBucketCorsCommand({ Bucket, CORSConfiguration: { CORSRules: [{ AllowedOrigins: [origin], AllowedMethods: ["PUT", "GET"], AllowedHeaders: ["content-type"], MaxAgeSeconds: 3600 }] } }));
    },
    close: () => client.destroy(),
  };
}
