export interface B2Config {
  keyId: string;
  applicationKey: string;
  bucketName: string;
  bucketId?: string;
}

interface B2AuthResponse {
  accountId: string;
  authorizationToken: string;
  apiUrl: string;
  downloadUrl: string;
}

async function sha1Hex(bytes: Uint8Array): Promise<string> {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const hashBuf = await crypto.subtle.digest('SHA-1', copy.buffer);
  return Array.from(new Uint8Array(hashBuf))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export async function authorizeB2(cfg: B2Config): Promise<B2AuthResponse> {
  const basic = btoa(`${cfg.keyId}:${cfg.applicationKey}`);
  const res = await fetch('https://api.backblazeb2.com/b2api/v2/b2_authorize_account', {
    headers: { Authorization: `Basic ${basic}` },
  });
  if (!res.ok) {
    const msg = await res.text();
    throw new Error(`B2 auth failed (${res.status}): ${msg}`);
  }
  return (await res.json()) as B2AuthResponse;
}

export async function resolveBucketId(cfg: B2Config, auth: B2AuthResponse): Promise<string> {
  if (cfg.bucketId) return cfg.bucketId;
  const listRes = await fetch(`${auth.apiUrl}/b2api/v2/b2_list_buckets`, {
    method: 'POST',
    headers: {
      Authorization: auth.authorizationToken,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ accountId: auth.accountId, bucketName: cfg.bucketName }),
  });
  if (!listRes.ok) {
    const msg = await listRes.text().catch(() => '');
    throw new Error(`B2 list_buckets failed (${listRes.status}): ${msg}`);
  }
  const listJson = (await listRes.json()) as { buckets?: Array<{ bucketId: string; bucketName: string }> };
  const found = listJson.buckets?.find((b) => b.bucketName === cfg.bucketName);
  if (found) return found.bucketId;

  const createRes = await fetch(`${auth.apiUrl}/b2api/v2/b2_create_bucket`, {
    method: 'POST',
    headers: {
      Authorization: auth.authorizationToken,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      accountId: auth.accountId,
      bucketName: cfg.bucketName,
      bucketType: 'allPrivate',
    }),
  });
  if (!createRes.ok) {
    const msg = await createRes.text().catch(() => '');
    throw new Error(`B2 create_bucket failed (${createRes.status}): ${msg}`);
  }
  const created = (await createRes.json()) as { bucketId?: string };
  if (!created.bucketId) {
    throw new Error('Could not resolve or create B2 bucket');
  }
  return created.bucketId;
}

export async function uploadToB2(
  cfg: B2Config,
  opts: { fileName: string; contentType: string; bytes: Uint8Array }
): Promise<{ fileId: string; fileName: string; contentLength: number }> {
  const auth = await authorizeB2(cfg);
  const bucketId = await resolveBucketId(cfg, auth);

  const urlRes = await fetch(`${auth.apiUrl}/b2api/v2/b2_get_upload_url`, {
    method: 'POST',
    headers: {
      Authorization: auth.authorizationToken,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ bucketId }),
  });
  if (!urlRes.ok) {
    throw new Error(`B2 get_upload_url failed (${urlRes.status})`);
  }
  const { uploadUrl, authorizationToken } = (await urlRes.json()) as {
    uploadUrl: string;
    authorizationToken: string;
  };

  const sha1 = await sha1Hex(opts.bytes);
  const encodedName = opts.fileName
    .split('/')
    .map((seg) => encodeURIComponent(seg))
    .join('/');

  const bodyBytes = new Uint8Array(opts.bytes.byteLength);
  bodyBytes.set(opts.bytes);

  const upRes = await fetch(uploadUrl, {
    method: 'POST',
    headers: {
      Authorization: authorizationToken,
      'X-Bz-File-Name': encodedName,
      'Content-Type': opts.contentType || 'b2/x-auto',
      'X-Bz-Content-Sha1': sha1,
    },
    body: bodyBytes,
  });
  if (!upRes.ok) {
    const errText = await upRes.text();
    throw new Error(`B2 upload failed (${upRes.status}): ${errText}`);
  }
  return (await upRes.json()) as { fileId: string; fileName: string; contentLength: number };
}

export async function downloadFromB2(cfg: B2Config, fileName: string): Promise<Response> {
  const auth = await authorizeB2(cfg);
  const encodedName = fileName
    .split('/')
    .map((seg) => encodeURIComponent(seg))
    .join('/');
  return fetch(`${auth.downloadUrl}/file/${cfg.bucketName}/${encodedName}`, {
    headers: { Authorization: auth.authorizationToken },
  });
}
