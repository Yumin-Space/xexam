# -*- coding: utf-8 -*-
"""The skips the phone walk accepts. Everything a check looks at exists on the seeded stack, so a check that finds nothing to look
at has found a fault: Run.rec (checks.py) turns every skip that is not listed here into a failure. Standard library only (the plan
job of CI runs test_ci_plan.py without the packages of the walk).

One entry: (check id, sizes the skip is right for or None = every size, why)."""


def _touch(w, h):
    return min(w, h) < 700


def _sidebar(w, h):
    return w >= 720


ALLOWED_SKIPS = [
    ('W-SH-3', lambda w, h: not _touch(w, h), 'the 44 px hit areas are a rule for touch sizes'),
    ('W-SH-4', None, 'this Chrome cannot emulate the safe-area insets'),
    ('W-LG-1', None, 'a System log shorter than the screen cannot be swiped'),
    ('W-V23-DR', _sidebar, 'from 720 px on the chat history is a sidebar, not a drawer'),
    ('W-V23-FW', _sidebar, 'from 720 px on the chat history is a sidebar, not a drawer'),
    ('W-V23-KB', _sidebar, 'from 720 px on the chat history is a sidebar, not a drawer'),
    ('W-V23-LS', _sidebar, 'from 720 px on the chat history is a sidebar, not a drawer'),
    ('W-V23-DL', _sidebar, 'from 720 px on the chat history is a sidebar, not a drawer'),
]


def allowed(check_id, size):
    """May `check_id` skip at `size` ("393x852")?"""
    try:
        w, h = (int(x) for x in str(size).split('x'))
    except ValueError:
        return False
    return any(cid == check_id and (when is None or when(w, h)) for cid, when, _ in ALLOWED_SKIPS)
