namespace sessionRemote {
namespace remote=ymcc::sleeppower::remote;
constexpr wchar_t kPeerSwitch[]=L"--private-session-offer-peer";

class Peer final {
    remote::KernelHandle process_,thread_;
public:
    static std::wstring ownImage() {
        std::wstring image(32768,L'\0');
        const auto length=GetModuleFileNameW(nullptr,image.data(),static_cast<DWORD>(image.size()));
        if(!length||length>=image.size())return {};
        image.resize(length);
        return image;
    }
    bool start(){return startImage(ownImage(),kPeerSwitch);}
    bool startImage(const std::wstring& image,const std::wstring& arguments) {
        if(image.empty())return false;
        std::wstring command=L"\""+image+L"\" "+arguments;
        STARTUPINFOW startup{};startup.cb=sizeof(startup);
        PROCESS_INFORMATION peer{};
        if(!CreateProcessW(image.c_str(),command.data(),nullptr,nullptr,FALSE,
                           CREATE_SUSPENDED|CREATE_NO_WINDOW,nullptr,nullptr,&startup,&peer))return false;
        process_.reset(peer.hProcess);thread_.reset(peer.hThread);return true;
    }
    HANDLE handle() const noexcept {return process_.get();}
    bool resume() noexcept {
        if(!thread_||ResumeThread(thread_.get())==static_cast<DWORD>(-1))return false;
        thread_.reset();return true;
    }
    bool finish() noexcept {
        if(!process_)return false;
        if(thread_&&!resume())return false;
        DWORD code=STILL_ACTIVE;
        return WaitForSingleObject(process_.get(),3000)==WAIT_OBJECT_0 &&
            GetExitCodeProcess(process_.get(),&code)&&code==0;
    }
    ~Peer(){if(thread_)(void)finish();}
};
}
