/** A TLD is letters only, so punycode TLDs are not accepted. */
export function isDomain(value: string) {
    return value.length <= 253 && /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i.test(value);
}
