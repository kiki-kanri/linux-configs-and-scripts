import { cryptoSha256 } from '@kikiutils/shared/crypto-hash';

interface GithubRelease {
    assets: Array<{
        browser_download_url: string;
        digest: null | string;
        name: string;
    }>;
    tag_name: string;
}

/**
 * Downloads an asset and verifies it against the SHA-256 digest GitHub records on upload.
 */
export async function downloadGithubReleaseAsset(release: GithubRelease, name: string) {
    const asset = release.assets.find((asset) => asset.name === name);
    const checksum = /^sha256:([\da-f]{64})$/.exec(asset?.digest ?? '')?.[1];
    if (!asset || !checksum) throw new Error(`Release ${release.tag_name} has no asset ${name} with a SHA-256 digest.`);
    const response = await fetch(asset.browser_download_url);
    if (!response.ok) throw new Error(`Failed to download ${name}: HTTP ${response.status}.`);
    const data = new Uint8Array(await response.arrayBuffer());
    if (cryptoSha256(data) !== checksum) throw new Error(`SHA-256 mismatch for ${name}.`);
    return data;
}

export async function fetchLatestGithubRelease(repository: string, tagPattern: RegExp) {
    const response = await fetch(
        `https://api.github.com/repos/${repository}/releases/latest`,
        { headers: { accept: 'application/vnd.github+json' } },
    );

    if (!response.ok) throw new Error(`Failed to fetch the latest ${repository} release: HTTP ${response.status}.`);
    const release = await response.json() as GithubRelease;
    if (!tagPattern.test(release.tag_name)) {
        throw new Error(`Unexpected ${repository} release tag ${release.tag_name}; check the release and update the pattern.`);
    }

    return release;
}
