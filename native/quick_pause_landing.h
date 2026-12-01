#pragma once

namespace ymcc {
enum class QuickPauseLanding { NotApplicable, Revoked, Steam, Xbox, Unavailable };

template<class Current, class Fullscreen, class Steam, class Xbox>
QuickPauseLanding tryQuickPauseLanding(const Current& current, const Fullscreen& fullscreen,
                                       const Steam& steam, const Xbox& xbox) {
    if (!current()) return QuickPauseLanding::Revoked;
    if (!fullscreen()) return QuickPauseLanding::NotApplicable;
    if (!current()) return QuickPauseLanding::Revoked;
    const bool steamForeground=steam();
    if (!current()) return QuickPauseLanding::Revoked;
    if (steamForeground) return QuickPauseLanding::Steam;
    if (!fullscreen() || !current()) return QuickPauseLanding::Revoked;
    const bool xboxForeground=xbox();
    if (!current()) return QuickPauseLanding::Revoked;
    return xboxForeground ? QuickPauseLanding::Xbox : QuickPauseLanding::Unavailable;
}
}
