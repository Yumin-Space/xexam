#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Self-test of ci_plan.py and skips.py on made-up reports (standard library only, about a second): python tools/phone-walk/test_ci_plan.py"""
import contextlib
import io
import json
import os
import sys
import tempfile
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
if HERE not in sys.path:
    sys.path.insert(0, HERE)

import ci_plan  # noqa: E402
import skips  # noqa: E402


def entry(cid, ok, lang='zh', detail='', size='393x852'):
    return {'id': cid, 'page': 'home', 'state': None, 'user': 'sam', 'size': size, 'lang': lang, 'theme': 'light', 'pass': ok,
            'detail': detail, 'screenshot': None, 'priority': 1, 'ms': 1000}


class Ids(unittest.TestCase):
    def test_a_check_without_any_entry_is_missing(self):
        got = [entry('W-A-1', True), entry('W-B-1', False), entry('W-C-1', None)]
        self.assertEqual(ci_plan.missing_ids(got, ['W-A-1', 'W-B-1', 'W-C-1']), [])
        self.assertEqual(ci_plan.missing_ids(got[:1], ['W-A-1', 'W-B-1', 'W-C-1']), ['W-B-1', 'W-C-1'])

    def test_every_id_of_the_checks_is_asked_for(self):
        ids = ci_plan.known_ids()
        self.assertGreater(len(ids), 150)
        self.assertEqual(ci_plan.missing_ids([]), ids)
        self.assertEqual(ci_plan.missing_ids([entry(i, True) for i in ids]), [])

    def test_skips_are_listed_with_their_reason(self):
        got = [entry('W-A-1', None, 'zh', 'too wide'), entry('W-A-1', None, 'en', 'too wide'), entry('W-A-1', True)]
        self.assertEqual(ci_plan.skipped(got), [('W-A-1', 'too wide', 2)])

    def test_ids_without_a_time_are_named(self):
        self.assertEqual(ci_plan.untimed({'seconds': {'W-A-1|zh': 3}}, ['W-A-1', 'W-B-1', 'W-SH-1']), ['W-B-1'])


class Skips(unittest.TestCase):
    def test_only_the_listed_skips_are_accepted(self):
        self.assertTrue(skips.allowed('W-SH-3', '1280x800'))
        self.assertFalse(skips.allowed('W-SH-3', '393x852'))
        self.assertTrue(skips.allowed('W-V23-DR', '740x360'))
        self.assertFalse(skips.allowed('W-V23-DR', '393x852'))
        self.assertFalse(skips.allowed('W-V13-RS', '393x852'))
        self.assertFalse(skips.allowed('W-SH-4', '-'))

    def test_every_listed_id_exists(self):
        ids = ci_plan.known_ids()
        self.assertEqual([i for i, _, _ in skips.ALLOWED_SKIPS if i not in ids], [])


class Merge(unittest.TestCase):
    def merge(self, reports):
        with tempfile.TemporaryDirectory() as root:
            dirs = []
            for lang, results in reports.items():
                d = os.path.join(root, 'walk-' + lang)
                os.makedirs(d)
                if results is not None:
                    with open(os.path.join(d, 'report.json'), 'w', encoding='utf-8') as fh:
                        json.dump({'seconds': 1, 'results': results}, fh)
                dirs.append(d)
            out = os.path.join(root, 'walk')
            with contextlib.redirect_stdout(io.StringIO()):
                code = ci_plan.merge_reports(dirs, out)
            with open(os.path.join(out, 'report.json'), encoding='utf-8') as fh:
                return code, json.load(fh)

    def test_a_failure_or_a_missing_report_fails_the_runner(self):
        self.assertEqual(self.merge({'zh': [entry('W-A-1', True)], 'en': [entry('W-A-1', True, 'en')]})[0], 0)
        self.assertEqual(self.merge({'zh': [entry('W-A-1', True)], 'en': [entry('W-A-1', False, 'en')]})[0], 1)
        self.assertEqual(self.merge({'zh': [entry('W-A-1', True)], 'en': None})[0], 1)

    def test_the_repeat_of_a_check_with_a_fixed_language_counts_once(self):
        _, doc = self.merge({'zh': [entry('W-A-1', True)], 'en': [entry('W-A-1', True)]})
        self.assertEqual(doc['summary']['total'], 1)


class Times(unittest.TestCase):
    def test_a_page_cut_by_theme_counts_both_halves_once(self):
        light, dark = dict(entry('W-SH-1', True), page='quiz:exam', ms=60000), dict(entry('W-SH-1', True), page='quiz:exam', ms=50000)
        _, pages = ci_plan.attribute({'a': [light], 'b': [dark]}, {'a': ['quiz'], 'b': ['quiz']}, {'a': 'light', 'b': 'dark'})
        self.assertEqual(pages['quiz|zh'], 120)


class Plan(unittest.TestCase):
    def test_the_plan_runs_every_check_once(self):
        timings, ids, pages = ci_plan.load_timings(), ci_plan.known_ids(), ci_plan.known_pages()
        mx = ci_plan.matrix(ci_plan.plan(timings, 12, ids, pages))
        self.assertEqual(ci_plan.validate(mx, ids, pages), [])


if __name__ == '__main__':
    unittest.main()
