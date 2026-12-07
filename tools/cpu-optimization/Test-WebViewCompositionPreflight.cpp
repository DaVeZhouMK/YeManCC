#include <windows.h>
#include <windowsx.h>
#include <dcomp.h>
#include <wrl.h>
#include <WebView2.h>
#include <cstring>

static LONG_PTR windowStyle = WS_EX_NOREDIRECTIONBITMAP;
static unsigned deviceRequests = 0;
static LONG_PTR fixtureWindowStyle(HWND, int) { return windowStyle; }
static HRESULT fixtureCreateDevice(IDXGIDevice*, REFIID, void**) {
    ++deviceRequests;
    return E_ACCESSDENIED;
}

#define GetWindowLongPtrW fixtureWindowStyle
#define DCompositionCreateDevice fixtureCreateDevice
#include "webview_composition_host.h"
#undef DCompositionCreateDevice
#undef GetWindowLongPtrW

struct Environment final : ICoreWebView2Environment3 {
    ULONG refs = 1;
    unsigned queries = 0, retains = 0, releases = 0;
    bool supported = true;

    ULONG STDMETHODCALLTYPE AddRef() override { ++retains; return ++refs; }
    ULONG STDMETHODCALLTYPE Release() override { ++releases; return --refs; }
    HRESULT STDMETHODCALLTYPE QueryInterface(REFIID iid, void** result) override {
        *result = nullptr;
        if (iid != __uuidof(ICoreWebView2Environment3)) return E_NOINTERFACE;
        ++queries;
        if (!supported) return E_NOINTERFACE;
        *result = static_cast<ICoreWebView2Environment3*>(this);
        AddRef();
        return S_OK;
    }
    HRESULT STDMETHODCALLTYPE CreateCoreWebView2Controller(HWND, ICoreWebView2CreateCoreWebView2ControllerCompletedHandler*) override { return E_NOTIMPL; }
    HRESULT STDMETHODCALLTYPE CreateWebResourceResponse(IStream*, int, LPCWSTR, LPCWSTR, ICoreWebView2WebResourceResponse**) override { return E_NOTIMPL; }
    HRESULT STDMETHODCALLTYPE get_BrowserVersionString(LPWSTR*) override { return E_NOTIMPL; }
    HRESULT STDMETHODCALLTYPE add_NewBrowserVersionAvailable(ICoreWebView2NewBrowserVersionAvailableEventHandler*, EventRegistrationToken*) override { return E_NOTIMPL; }
    HRESULT STDMETHODCALLTYPE remove_NewBrowserVersionAvailable(EventRegistrationToken) override { return E_NOTIMPL; }
    HRESULT STDMETHODCALLTYPE CreateWebResourceRequest(LPCWSTR, LPCWSTR, IStream*, LPCWSTR, ICoreWebView2WebResourceRequest**) override { return E_NOTIMPL; }
    HRESULT STDMETHODCALLTYPE CreateCoreWebView2CompositionController(HWND, ICoreWebView2CreateCoreWebView2CompositionControllerCompletedHandler*) override { return E_NOTIMPL; }
    HRESULT STDMETHODCALLTYPE CreateCoreWebView2PointerInfo(ICoreWebView2PointerInfo**) override { return E_NOTIMPL; }
};

int main() {
    Environment reuse, generic, unsupported;
    using Microsoft::WRL::ComPtr;
    using ymcc::webview::CompositionHost;
    CompositionHost host;
    const auto window = reinterpret_cast<HWND>(static_cast<UINT_PTR>(1));
    ComPtr<ICoreWebView2Environment3> acquired;
    if (FAILED(reuse.QueryInterface(IID_PPV_ARGS(&acquired))) || reuse.refs != 2) return 1;
    if (host.prepare(window, &reuse, acquired.Get()) != E_ACCESSDENIED ||
        std::strcmp(host.failureStage(), "composition-device") || host.active() ||
        reuse.refs != 2 || reuse.queries != 1 || reuse.retains != 2 || reuse.releases != 1 || deviceRequests != 1) return 2;
    acquired.Reset();
    if (reuse.refs != 1 || reuse.releases != 2) return 3;
    if (host.prepare(window, &generic) != E_ACCESSDENIED ||
        std::strcmp(host.failureStage(), "composition-device") || host.active() ||
        generic.refs != 1 || generic.queries != 1 || generic.retains != 1 || generic.releases != 1 || deviceRequests != 2) return 4;
    unsupported.supported = false;
    if (host.prepare(window, &unsupported) != E_NOINTERFACE ||
        std::strcmp(host.failureStage(), "environment-query") || unsupported.queries != 1 || unsupported.refs != 1 || deviceRequests != 2) return 5;
    windowStyle = 0;
    if (host.prepare(window, &generic, &generic) != E_INVALIDARG ||
        std::strcmp(host.failureStage(), "window-creation-style") || generic.retains != 1 || deviceRequests != 2) return 6;
    return 0;
}
