#pragma once
#include "manual_debug_session.h"

namespace ymcc::manualdebug {
// Native-only, per-user and per-installation. Never deserialize a WebView preference
// as a grant. DPAPI does not protect against other code running as this Windows user.
struct GrantStore {
    enum class Result { absent, valid, unavailable };
    std::wstring path;
    std::array<BYTE,32> binding{};
    bool init(const std::wstring& root){
        wchar_t image[32768]{};
        const DWORD len=GetModuleFileNameW(nullptr,image,32768);
        if(root.empty()||!len||len>=32768)return false;
        if(BCryptHash(BCRYPT_SHA256_ALG_HANDLE,nullptr,0,reinterpret_cast<PUCHAR>(image),
            len*sizeof(wchar_t),binding.data(),static_cast<ULONG>(binding.size()))<0)return false;
        const auto id=hexString(binding.data(),16);
        path=root+L"\\debug-access-v1-"+std::wstring(id.begin(),id.end())+L".bin";
        return true;
    }
    static bool regular(HANDLE file,const std::wstring& expected){
        wchar_t actual[32768]{};
        const auto len=GetFinalPathNameByHandleW(file,actual,32768,FILE_NAME_NORMALIZED|VOLUME_NAME_DOS);
        BY_HANDLE_FILE_INFORMATION info{};
        return len&&len<32768&&!_wcsicmp(actual,(L"\\\\?\\"+expected).c_str())&&GetFileType(file)==FILE_TYPE_DISK&&
            GetFileInformationByHandle(file,&info)&&info.nNumberOfLinks==1&&
            !(info.dwFileAttributes&(FILE_ATTRIBUTE_REPARSE_POINT|FILE_ATTRIBUTE_DIRECTORY));
    }
    static bool eraseHandle(HANDLE file){
        FILE_DISPOSITION_INFO remove{TRUE};
        return SetFileInformationByHandle(file,FileDispositionInfo,&remove,sizeof(remove))!=FALSE;
    }
    static bool eraseFile(const std::wstring& target){
        Handle file(CreateFileW(target.c_str(),DELETE|FILE_READ_ATTRIBUTES,0,nullptr,OPEN_EXISTING,FILE_FLAG_OPEN_REPARSE_POINT,nullptr));
        if(!file)return GetLastError()==ERROR_FILE_NOT_FOUND;
        return regular(file.h,target)&&eraseHandle(file.h);
    }
    bool forget() const {
        if(path.empty())return false;
        const auto block=path+L".revoked";
        if(eraseFile(path))return eraseFile(block);
        // Even when a reader locked the record, block restoration on the next launch.
        // A blocked/unknown state still needs an explicit cleanup retry in the UI.
        Handle marker(CreateFileW(block.c_str(),GENERIC_WRITE,0,nullptr,CREATE_NEW,
            FILE_ATTRIBUTE_NORMAL|FILE_FLAG_OPEN_REPARSE_POINT,nullptr));
        return false;
    }
    bool blocked() const {
        return GetFileAttributesW((path+L".revoked").c_str())!=INVALID_FILE_ATTRIBUTES||GetLastError()!=ERROR_FILE_NOT_FOUND;
    }
    struct Blob : DATA_BLOB {
        Blob():DATA_BLOB{}{}
        ~Blob(){if(pbData){SecureZeroMemory(pbData,cbData);LocalFree(pbData);}}
    };
    // Fixed, versioned payload: 4-byte marker, two boolean permissions, pairing secret.
    bool save(const Session& s){
        if(path.empty()||blocked()||!s.scope.permanent||!validPairing(s.pairing))return false;
        BYTE payload[38]={'Y','M','D',1,BYTE(s.scope.logs),BYTE(s.scope.messages)};
        memcpy(payload+6,s.pairing.data(),32);
        DATA_BLOB plain{sizeof(payload),payload},entropy{static_cast<DWORD>(binding.size()),binding.data()};
        Blob protectedData;
        const BOOL ok=CryptProtectData(&plain,L"YeManCC Debug v1",&entropy,nullptr,nullptr,
            CRYPTPROTECT_UI_FORBIDDEN,&protectedData);
        SecureZeroMemory(payload,sizeof(payload));
        if(!ok||protectedData.cbData>4096-32)return false;
        // Check accidental corruption of the entire envelope, including provider metadata.
        // This unkeyed checksum is not an authentication boundary. DPAPI protects the payload.
        BYTE digest[32]{};
        if(BCryptHash(BCRYPT_SHA256_ALG_HANDLE,nullptr,0,protectedData.pbData,protectedData.cbData,digest,32)<0)return false;
        // Never overwrite another grant. Incomplete records cannot restore.
        Handle file(CreateFileW(path.c_str(),GENERIC_WRITE|DELETE|FILE_READ_ATTRIBUTES,0,nullptr,CREATE_NEW,
            FILE_ATTRIBUTE_NORMAL|FILE_FLAG_OPEN_REPARSE_POINT,nullptr));
        if(!file)return false;
        DWORD written=0;
        if(regular(file.h,path)&&WriteFile(file.h,protectedData.pbData,protectedData.cbData,&written,nullptr)&&
           written==protectedData.cbData&&WriteFile(file.h,digest,32,&written,nullptr)&&written==32&&FlushFileBuffers(file.h))return true;
        eraseHandle(file.h);
        return false;
    }
    Result load(Options& opt,std::string& secret){
        if(path.empty()||blocked())return Result::unavailable;
        Handle file(CreateFileW(path.c_str(),GENERIC_READ,FILE_SHARE_READ,nullptr,OPEN_EXISTING,FILE_FLAG_OPEN_REPARSE_POINT,nullptr));
        if(!file)return GetLastError()==ERROR_FILE_NOT_FOUND?Result::absent:Result::unavailable;
        LARGE_INTEGER size{};
        BYTE bytes[4096]{};DWORD read=0;
        if(!regular(file.h,path)||!GetFileSizeEx(file.h,&size)||size.QuadPart<=32||size.QuadPart>4096||
           !ReadFile(file.h,bytes,sizeof(bytes),&read,nullptr)||read!=size.QuadPart)return Result::unavailable;
        BYTE digest[32]{};
        if(BCryptHash(BCRYPT_SHA256_ALG_HANDLE,nullptr,0,bytes,read-32,digest,32)<0||
           memcmp(digest,bytes+read-32,32)!=0)return Result::unavailable;
        DATA_BLOB encrypted{read-32,bytes},entropy{static_cast<DWORD>(binding.size()),binding.data()};
        Blob plain;
        if(!CryptUnprotectData(&encrypted,nullptr,&entropy,nullptr,nullptr,CRYPTPROTECT_UI_FORBIDDEN,&plain)||
           plain.cbData!=38||memcmp(plain.pbData,"YMD\x01",4)||plain.pbData[4]>1||plain.pbData[5]>1)
            return Result::unavailable;
        secret.assign(reinterpret_cast<const char*>(plain.pbData+6),32);
        if(!validPairing(secret))return Result::unavailable;
        opt={true,plain.pbData[4]!=0,plain.pbData[5]!=0};
        return Result::valid;
    }
};
} // namespace ymcc::manualdebug
