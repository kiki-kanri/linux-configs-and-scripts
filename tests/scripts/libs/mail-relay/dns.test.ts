import {
    describe,
    expect,
    it,
} from 'bun:test';

import {
    isDmarcRecord,
    mergeDmarcPolicy,
    parseTags,
} from '../../../../scripts/libs/mail-relay/dns';

describe('isDmarcRecord', () => {
    it('accepts a DMARC1 version tag followed by a separator or nothing', () => {
        expect(isDmarcRecord('v=DMARC1')).toBe(true);
        expect(isDmarcRecord('v=DMARC1;p=none')).toBe(true);
        expect(isDmarcRecord('v=DMARC1 ; p=none')).toBe(true);
    });

    it('rejects other records and versions', () => {
        expect(isDmarcRecord('v=DMARC10; p=none')).toBe(false);
        expect(isDmarcRecord('v=spf1 -all')).toBe(false);
        expect(isDmarcRecord('p=none; v=DMARC1')).toBe(false);
        expect(isDmarcRecord('v=dmarc1; p=none')).toBe(false);
    });
});

describe('parseTags', () => {
    it('trims tags and values and skips empty parts', () => {
        expect([...parseTags(' v=DMARC1 ;p=none;  rua=mailto:dmarc@example.com ; ')]).toEqual([
            [
                'v',
                'DMARC1',
            ],
            [
                'p',
                'none',
            ],
            [
                'rua',
                'mailto:dmarc@example.com',
            ],
        ]);
    });

    it('splits a tag at its first equals sign only', () => {
        expect(parseTags('rua=mailto:a@example.com?x=y').get('rua')).toBe('mailto:a@example.com?x=y');
    });
});

describe('mergeDmarcPolicy', () => {
    it('returns a record that already rejects with strict alignment as is', () => {
        const record = 'v=DMARC1;p=reject;rua=mailto:dmarc@example.com;adkim=s;aspf=s';
        expect(mergeDmarcPolicy(record)).toBe(record);
    });

    it('raises a weaker policy and keeps the report addresses', () => {
        expect(mergeDmarcPolicy('v=DMARC1; p=none; rua=mailto:dmarc@example.com; ruf=mailto:forensic@example.com'))
            .toBe('v=DMARC1; p=reject; rua=mailto:dmarc@example.com; ruf=mailto:forensic@example.com; adkim=s; aspf=s');
    });

    it('makes relaxed alignment strict', () => {
        expect(mergeDmarcPolicy('v=DMARC1; p=reject; adkim=r; aspf=s')).toBe('v=DMARC1; p=reject; adkim=s; aspf=s');
        expect(mergeDmarcPolicy('v=DMARC1; p=reject')).toBe('v=DMARC1; p=reject; adkim=s; aspf=s');
    });

    it('drops pct and test mode, under which receivers apply less than reject', () => {
        expect(mergeDmarcPolicy('v=DMARC1; p=reject; pct=50; adkim=s; aspf=s')).toBe('v=DMARC1; p=reject; adkim=s; aspf=s');
        expect(mergeDmarcPolicy('v=DMARC1; p=reject; t=y; adkim=s; aspf=s')).toBe('v=DMARC1; p=reject; adkim=s; aspf=s');
    });

    it('keeps the subdomain policy and other tags in their order', () => {
        expect(mergeDmarcPolicy('v=DMARC1; p=quarantine; sp=none; fo=1; rua=mailto:dmarc@example.com'))
            .toBe('v=DMARC1; p=reject; sp=none; fo=1; rua=mailto:dmarc@example.com; adkim=s; aspf=s');
    });
});
