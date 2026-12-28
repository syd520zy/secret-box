"""Optional private OSS replica. No bucket listing, public ACL or long-lived download URL."""

import uuid
import alibabacloud_oss_v2 as oss


class DeliveryReplica:
    def __init__(self, region, bucket, client=None):
        self.bucket = bucket
        if client is None:
            cfg = oss.config.load_default()
            cfg.region = region
            cfg.credentials_provider = (
                oss.credentials.EnvironmentVariableCredentialsProvider()
            )
            client = oss.Client(cfg)
        self.client = client

    def location(self, target):
        return dict(bucket=self.bucket, key=f"anxin/delivery/{uuid.UUID(target)}.axb")

    def put(self, target, body):
        self.client.put_object(
            oss.PutObjectRequest(
                **self.location(target),
                body=body,
                content_type="application/octet-stream",
                cache_control="no-store",
            )
        )
        if self.read(target, len(body)) != body:
            raise IOError("OSS readback failed")

    def read(self, target, size):
        result = self.client.get_object(oss.GetObjectRequest(**self.location(target)))
        try:
            return result.body.read(size + 1)
        finally:
            result.body.close()

    def remove(self, target):
        self.client.delete_object(oss.DeleteObjectRequest(**self.location(target)))
