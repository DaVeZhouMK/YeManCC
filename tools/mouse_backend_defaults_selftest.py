import unittest

from ai_log_reader import mouse_backend_defaults_projection


class MouseBackendDefaultsTest(unittest.TestCase):
    def test_requires_exact_marker_context_and_no_inline_fields(self):
        row = dict(event='mouse-mode-context', backend='ymcc', verification='backend-state', mouseBackendDefaultsV1=1)
        expected = dict(ymccAvailable=True, joyxoffAvailable=True, joyxoffOn=False, desktopVirtualBlocked=False,
                        mappingVerified=False, foregroundTransientGraceMs=250)
        self.assertEqual(mouse_backend_defaults_projection(row), dict(state='restored', fields=expected))
        for marker in (True, 1.0, '1', None, 2):
            self.assertEqual(mouse_backend_defaults_projection(dict(row, mouseBackendDefaultsV1=marker)),
                             dict(state='invalid-marker'))
        for key in expected:
            self.assertEqual(mouse_backend_defaults_projection(dict(row, **{key: expected[key]})),
                             dict(state='conflicting-inline-fields'))
        for delta in (dict(backend='joyxoff'), dict(verification='process-liveness'), dict(cachedWindowSample=False)):
            self.assertEqual(mouse_backend_defaults_projection(dict(row, **delta)), dict(state='invalid-context'))
        self.assertIsNone(mouse_backend_defaults_projection(dict(row, event='mouse-mode-cycle-result')))
        del row['mouseBackendDefaultsV1']
        self.assertIsNone(mouse_backend_defaults_projection(row))


if __name__ == '__main__':
    unittest.main()
