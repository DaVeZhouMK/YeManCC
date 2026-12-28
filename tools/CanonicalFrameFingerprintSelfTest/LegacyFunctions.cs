    private static string CanonicalFrameHash(int buttons, float lx, float ly, float rx, float ry, float lt, float rt)
    {
        // Keep the existing decimal-buttons + six uppercase IEEE-754 X8 words.
        // Write the same UTF-8 bytes directly; do not normalize signed zero or
        // quantize input. Only the returned 64-character hash is allocated.
        // 256 also covers the legacy 79-char limit with a non-ASCII minus sign.
        Span<byte> canonical = stackalloc byte[256];
        if (!buttons.TryFormat(canonical, out var count))
            throw new InvalidOperationException("canonical-frame-buttons-format-failed");
        AppendFrameHashBits(canonical, ref count, lx);
        AppendFrameHashBits(canonical, ref count, ly);
        AppendFrameHashBits(canonical, ref count, rx);
        AppendFrameHashBits(canonical, ref count, ry);
        AppendFrameHashBits(canonical, ref count, lt);
        AppendFrameHashBits(canonical, ref count, rt);
        Span<byte> hash = stackalloc byte[32];
        SHA256.HashData(canonical[..count], hash);
        return Convert.ToHexStringLower(hash);
    }

    private static void AppendFrameHashBits(Span<byte> destination, ref int count, float value)
    {
        const string hex = "0123456789ABCDEF";
        destination[count++] = (byte)'|';
        var bits = unchecked((uint)BitConverter.SingleToInt32Bits(value));
        for (var shift = 28; shift >= 0; shift -= 4)
            destination[count++] = (byte)hex[(int)((bits >> shift) & 0xf)];
    }
