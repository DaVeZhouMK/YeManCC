#include "webview_process_efficiency.h"

using Microsoft::WRL::ComPtr;

struct Environment final : ICoreWebView2Environment8 {
    ULONG refs = 1;
    unsigned queries = 0, registrations = 0, scans = 0;
    bool supported = true, registerEvent = true;
    ComPtr<ICoreWebView2ProcessInfosChangedEventHandler> handler;

    ULONG STDMETHODCALLTYPE AddRef() override { return ++refs; }
    ULONG STDMETHODCALLTYPE Release() override { return --refs; }
    HRESULT STDMETHODCALLTYPE QueryInterface(REFIID iid, void** value) override {
        *value = nullptr;
        if (iid == __uuidof(ICoreWebView2Environment8)) {
            ++queries;
            SetLastError(ERROR_NOT_FOUND);
            if (!supported) return E_NOINTERFACE;
        } else if (iid != __uuidof(IUnknown)) {
            return E_NOINTERFACE;
        }
        *value = static_cast<ICoreWebView2Environment8*>(this);
        AddRef();
        return S_OK;
    }
    HRESULT STDMETHODCALLTYPE add_ProcessInfosChanged(ICoreWebView2ProcessInfosChangedEventHandler* callback, EventRegistrationToken* token) override {
        ++registrations;
        if (!registerEvent) return E_FAIL;
        handler = callback;
        token->value = 1;
        return S_OK;
    }
    HRESULT STDMETHODCALLTYPE remove_ProcessInfosChanged(EventRegistrationToken) override { return E_NOTIMPL; }
    HRESULT STDMETHODCALLTYPE GetProcessInfos(ICoreWebView2ProcessInfoCollection** value) override {
        ++scans;
        *value = nullptr;
        SetLastError(ERROR_ACCESS_DENIED);
        return E_FAIL;
    }
    HRESULT STDMETHODCALLTYPE CreateCoreWebView2Controller(HWND, ICoreWebView2CreateCoreWebView2ControllerCompletedHandler*) override { return E_NOTIMPL; }
    HRESULT STDMETHODCALLTYPE CreateWebResourceResponse(IStream*, int, LPCWSTR, LPCWSTR, ICoreWebView2WebResourceResponse**) override { return E_NOTIMPL; }
    HRESULT STDMETHODCALLTYPE get_BrowserVersionString(LPWSTR*) override { return E_NOTIMPL; }
    HRESULT STDMETHODCALLTYPE add_NewBrowserVersionAvailable(ICoreWebView2NewBrowserVersionAvailableEventHandler*, EventRegistrationToken*) override { return E_NOTIMPL; }
    HRESULT STDMETHODCALLTYPE remove_NewBrowserVersionAvailable(EventRegistrationToken) override { return E_NOTIMPL; }
    HRESULT STDMETHODCALLTYPE CreateWebResourceRequest(LPCWSTR, LPCWSTR, IStream*, LPCWSTR, ICoreWebView2WebResourceRequest**) override { return E_NOTIMPL; }
    HRESULT STDMETHODCALLTYPE CreateCoreWebView2CompositionController(HWND, ICoreWebView2CreateCoreWebView2CompositionControllerCompletedHandler*) override { return E_NOTIMPL; }
    HRESULT STDMETHODCALLTYPE CreateCoreWebView2PointerInfo(ICoreWebView2PointerInfo**) override { return E_NOTIMPL; }
    HRESULT STDMETHODCALLTYPE GetAutomationProviderForWindow(HWND, IUnknown**) override { return E_NOTIMPL; }
    HRESULT STDMETHODCALLTYPE add_BrowserProcessExited(ICoreWebView2BrowserProcessExitedEventHandler*, EventRegistrationToken*) override { return E_NOTIMPL; }
    HRESULT STDMETHODCALLTYPE remove_BrowserProcessExited(EventRegistrationToken) override { return E_NOTIMPL; }
    HRESULT STDMETHODCALLTYPE CreatePrintSettings(ICoreWebView2PrintSettings**) override { return E_NOTIMPL; }
    HRESULT STDMETHODCALLTYPE get_UserDataFolder(LPWSTR*) override { return E_NOTIMPL; }
};

int main() {
    using ymcc::processEfficiency::attachWebViewEfficiency;
    Environment initial, unsupported, failedRegistration;
    attachWebViewEfficiency(&initial);
    if (initial.queries != 1 || initial.registrations != 1 || initial.scans != 1 || !initial.handler || initial.refs != 1) return 1;
    SetLastError(ERROR_TIMEOUT);
    if (initial.handler->Invoke(&initial, nullptr) != S_OK || GetLastError() != ERROR_TIMEOUT ||
        initial.queries != 2 || initial.scans != 2 || initial.refs != 1) return 2;
    unsupported.supported = false;
    attachWebViewEfficiency(&unsupported);
    if (unsupported.queries != 1 || unsupported.scans || unsupported.registrations || unsupported.refs != 1) return 3;
    failedRegistration.registerEvent = false;
    attachWebViewEfficiency(&failedRegistration);
    if (failedRegistration.queries != 1 || failedRegistration.registrations != 1 || failedRegistration.scans != 1 || failedRegistration.refs != 1) return 4;
    return 0;
}
