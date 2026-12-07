# GPD WIN MAX 3 WinRT default axes

Scope: `GPD / G1638-01`, WinRT gyro and accelerometer on `ACPI#BMI0160#1`.
This is a YeManCC field-derived recipe, not an HC or factory matrix.

Samples from `imu.raw` in `input-capture.jsonl` and its `.prev` segment were
deduplicated by gyro sequence and filtered to a gyro/accel skew of at most 35 ms.

| Capture SHA-256 | Motion window (ms) | Dominant raw axis |
| --- | --- | --- |
| `ece0c18910df1efc7d209bb50d811782f9214872b732aa677b2ea0c851dfc68f` | 55749000-55755999, left/right | Z |
| `eaed19c748abef14808861eb16f5c322a5b677c39729f0b15a49b2871803c8ac` | 55368000-55377999, up/down | Y |
| `c4cab3d8253d7ff988e3b966a30606970391652d2d54f5279482ab3550c9454a` | 55416000-55426999, corroborating left/right window | Z |

The last capture also has a separate X-dominant window at 55458000-55468999.
It is not pooled with the Z-dominant movement or assigned a physical label.

Default Local Space uses `(Z, X)` for (horizontal, vertical). The prior generic
`(X, Z, Y)` mapping put raw Y on horizontal and raw X on vertical. The new
`(Y, -X, Z)` mapping uses the same proper rotation for gyro and accelerometer
and has a new calibration identity.

The recordings label neither sign of the separate movements, and motion output
was disabled. They establish axis assignment, not real-game direction or
physical acceptance. User inversion and alternate steering settings are unchanged.
