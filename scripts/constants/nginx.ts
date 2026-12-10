// apt.llvm.org keeps only the latest point release of a major, so the toolchain is pinned by major alone.
export const llvmMajor = 23;

// Everything nginx is linked with is built from these. `directory` is the top-level directory of the archive. GitHub archives are pinned by commit: a tag can be moved.
export const nginxSources = {
    brotli: {
        directory: 'brotli-db24a98aed38a16de78cc05ca15cdd8dc2a0d92d',
        sha256: '113b9685dfc14dd2f3360d077283266eec2fbdfb0fe3e5600f11be151da0d68e',
        // v1.2.1
        url: 'https://github.com/google/brotli/archive/db24a98aed38a16de78cc05ca15cdd8dc2a0d92d.tar.gz',
    },
    brotliModule: {
        directory: 'ngx_brotli-53e0fb55f250f48fe80c0ddbf6c0f7103cdbaae1',
        sha256: '27a4352dae4ba4922f9f013f3f0d02359aceeef2701872efa42849c3ba05457a',
        url: 'https://github.com/google/ngx_brotli/archive/53e0fb55f250f48fe80c0ddbf6c0f7103cdbaae1.tar.gz',
    },
    headersMoreModule: {
        directory: 'headers-more-nginx-module-e30b10e0bb1cfb042d76ba3a865410ff95d65660',
        sha256: '7ae52431c2dd9dd98970d05b4b017e55b9261af1bdfdbf827633daf730503503',
        // v0.42
        url: 'https://github.com/openresty/headers-more-nginx-module/archive/e30b10e0bb1cfb042d76ba3a865410ff95d65660.tar.gz',
    },
    nginx: {
        directory: 'nginx-1.31.11',
        sha256: '70a9423c0adb82c6092ce2aed7b724c0fb5a50ca15749b1be36f5d76eb19915e',
        url: 'https://nginx.org/download/nginx-1.31.11.tar.gz',
    },
    openssl: {
        directory: 'openssl-4.1.1',
        sha256: 'cb6a1080edd2f71fd0cf785d57df479fe67998aa166151f407cb50e50db8fc62',
        url: 'https://github.com/openssl/openssl/releases/download/openssl-4.1.1/openssl-4.1.1.tar.gz',
    },
    pcre2: {
        directory: 'pcre2-10.49',
        sha256: '929f0b20e62879252a15886b06c89f1edef61a363cbd5826fb041080a5e557ae',
        url: 'https://github.com/PCRE2Project/pcre2/releases/download/pcre2-10.49/pcre2-10.49.tar.gz',
    },
    zlib: {
        directory: 'zlib-1.4',
        sha256: '02dd159783677a749c04adbdd02b55b8a2bcc7e054f51b76b549199a916ad584',
        url: 'https://github.com/madler/zlib/releases/download/v1.4/zlib-1.4.tar.gz',
    },
    zstd: {
        directory: 'zstd-1.6.0',
        sha256: '2ba599ae2a257976278e7e71e998433a387bfd18aa7b78678229fd5d84f5e9b8',
        url: 'https://github.com/facebook/zstd/releases/download/v1.6.0/zstd-1.6.0.tar.gz',
    },
    zstdModule: {
        directory: 'ngx_http_zstd_module-33324b7e365b65a0b157973c07d48a12b69749de',
        sha256: '743509a5af8ed752fe721196d69941ae251f6dca6113f924f9c95463a32b9666',
        // 0.2.0
        url: 'https://github.com/HanadaLee/ngx_http_zstd_module/archive/33324b7e365b65a0b157973c07d48a12b69749de.tar.gz',
    },
};

// One set for nginx and every library linked into it. The hardening flags stay whatever they cost; -march=native ties the binary to this machine's CPU, so a host moved to an older one reruns the script.
export const nginxCompileFlags = [
    '-O3',
    '-march=native',
    '-fno-plt',
    '-flto=thin',
    '-fstack-protector-strong',
    '-fstack-clash-protection',
    '-fcf-protection=full',
    '-ftrivial-auto-var-init=zero',
    // Some distributions define it in the compiler already, at a lower level.
    '-U_FORTIFY_SOURCE',
    '-D_FORTIFY_SOURCE=3',
];

export const nginxLinkFlags = [
    '-fuse-ld=lld',
    '-flto=thin',
    '-Wl,--as-needed',
    '-Wl,--gc-sections',
    // Not --icf=all, which merges functions whose addresses the program compares.
    '-Wl,--icf=safe',
    '-Wl,-z,relro',
    '-Wl,-z,now',
    // Needs glibc 2.36, which every supported release has.
    '-Wl,-z,pack-relative-relocs',
];

export const nginxConfigureOptions = [
    '--prefix=/etc/nginx',
    '--sbin-path=/usr/sbin/nginx',
    '--conf-path=/etc/nginx/nginx.conf',
    '--error-log-path=/var/log/nginx/error.log',
    '--http-log-path=/var/log/nginx/access.log',
    '--pid-path=/run/nginx.pid',
    '--lock-path=/run/nginx.lock',
    '--http-client-body-temp-path=/var/cache/nginx/client_temp',
    '--http-fastcgi-temp-path=/var/cache/nginx/fastcgi_temp',
    '--http-proxy-temp-path=/var/cache/nginx/proxy_temp',
    '--http-scgi-temp-path=/var/cache/nginx/scgi_temp',
    '--http-uwsgi-temp-path=/var/cache/nginx/uwsgi_temp',
    '--user=nginx',
    '--group=nginx',
    '--with-compat',
    '--with-http_addition_module',
    '--with-http_auth_request_module',
    '--with-http_dav_module',
    '--with-http_flv_module',
    '--with-http_gunzip_module',
    '--with-http_gzip_static_module',
    '--with-http_mp4_module',
    '--with-http_random_index_module',
    '--with-http_realip_module',
    '--with-http_secure_link_module',
    '--with-http_slice_module',
    '--with-http_ssl_module',
    '--with-http_stub_status_module',
    '--with-http_sub_module',
    '--with-http_v2_module',
    '--with-http_v3_module',
    '--with-mail',
    '--with-mail_ssl_module',
    '--with-pcre-jit',
    '--with-stream',
    '--with-stream_realip_module',
    '--with-stream_ssl_module',
    '--with-stream_ssl_preread_module',
    '--with-threads',
    '--without-poll_module',
    '--without-select_module',
];

// What install/nginx.ts offers to allow in UFW, grouped into one rule per comment and protocol.
export const nginxWebPorts = [
    {
        comment: 'web',
        port: 80,
        protocol: 'tcp',
    },
    {
        comment: 'web',
        port: 443,
        protocol: 'tcp',
    },
    {
        comment: 'http3',
        port: 443,
        protocol: 'udp',
    },
];
