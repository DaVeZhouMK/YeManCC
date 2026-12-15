#pragma once
// Optional value reuse inside the existing native collector only. No IO,
// worker, timer, producer timestamp, global identity cache or shared mutation.
#include <array>
#include <cstdint>
#include <cstring>
#include <optional>
#include <string_view>
#include <memory>
#include <type_traits>
#include <utility>
namespace ymcc::monitorparse {
template<class Packet> class Reuse {
    static_assert(std::is_nothrow_copy_constructible_v<Packet>&&std::is_nothrow_copy_assignable_v<Packet>,
        "Source reuse requires a bounded nonallocating packet copy");
public:
    using Key=std::array<std::uint64_t,11>; // Full stamp plus observed period.
    static constexpr std::size_t byteLimit=1024*1024;
    static constexpr std::uint64_t minimumPeriodMs=1500,maximumPeriodMs=60000;
private:
    std::unique_ptr<unsigned char[]> bytes_;
    std::size_t capacity_=0;
    std::optional<Packet> packet_;
    Key key_{};
    std::size_t rowBytes_=0,sensorBytes_=0;
    std::uint64_t generation_=0;
    std::uint32_t source_=UINT32_MAX;
    std::array<wchar_t,260> target_{};
    std::size_t targetSize_=0;
    std::uint8_t projection_=0;
    bool staged_=false;
    Reuse& operator=(Reuse&&)=default;
public:
    Reuse()=default;
    Reuse(const Reuse&)=delete;
    Reuse& operator=(const Reuse&)=delete;
    void reset()noexcept{
        packet_.reset();bytes_.reset();capacity_=0;
        rowBytes_=sensorBytes_=0;staged_=false;
    }
    void begin(std::uint64_t generation)noexcept{
        if(generation!=generation_){reset();generation_=generation;source_=UINT32_MAX;}
    }
    void bindSource(std::uint32_t source)noexcept{
        if(source!=source_){reset();source_=source;}
    }
    bool isBoundTo(std::uint32_t source)const noexcept{return source_==source;}
    void adopt(Reuse& candidate)noexcept{
        if(this==&candidate)return;
        const auto generation=generation_;
        *this=std::move(candidate);
        generation_=generation;
        candidate.reset();
    }
    bool bindTarget(std::wstring_view target)noexcept{
        if(target.size()>target_.size()){reset();return false;}
        if(target!=std::wstring_view(target_.data(),targetSize_)){
            packet_.reset();
            targetSize_=target.size();
            if(targetSize_)target.copy(target_.data(),targetSize_);
        }
        return true;
    }
    static bool supportsStage(std::size_t rows, std::size_t sensors) noexcept {
        return rows > 0 && sensors > 0 && rows <= byteLimit && sensors <= byteLimit - rows;
    }
    static bool supports(std::uint64_t period,std::size_t rows,std::size_t sensors)noexcept{
        return period>=minimumPeriodMs&&period<=maximumPeriodMs&&supportsStage(rows,sensors);
    }
    bool sensorsMatch(const void* sensors,std::size_t size)const noexcept{
        return staged_&&sensors&&size==sensorBytes_&&bytes_&&
            std::memcmp(bytes_.get()+rowBytes_,sensors,size)==0;
    }
    bool matchesKey(const Key& key,std::uint8_t projection)const noexcept{
        return packet_&&key_==key&&projection_==projection;
    }
    bool rowsMatch(const void* rows,std::size_t size)const noexcept{
        return staged_&&rows&&size==rowBytes_&&bytes_&&
            std::memcmp(bytes_.get(),rows,size)==0;
    }
    // Keep the combined check for fixture replay of earlier parser versions.
    bool matches(const Key& key,std::uint8_t projection,const void* rows,std::size_t rowSize,
                 const void* sensors,std::size_t sensorSize)const noexcept{
        return matchesKey(key,projection)&&sensorsMatch(sensors,sensorSize)&&rowsMatch(rows,rowSize);
    }
    bool restore(Packet& out)const noexcept{
        if(!packet_)return false;
        try{out=*packet_;return true;}catch(...){return false;}
    }
    bool stage(const Key& key,std::uint8_t projection,const void* rows,std::size_t rowSize,
               const void* sensors,std::size_t sensorSize)noexcept{
        if(!rows||!sensors||!supportsStage(rowSize,sensorSize)){reset();return false;}
        try{
            packet_.reset();staged_=false;const auto total=rowSize+sensorSize;
            if(total>capacity_){
                // Both byte ranges are copied in full before staging is exposed.
                bytes_=std::make_unique_for_overwrite<unsigned char[]>(total);
                capacity_=total;
            }
            std::memcpy(bytes_.get(),rows,rowSize);std::memcpy(bytes_.get()+rowSize,sensors,sensorSize);
            key_=key;projection_=projection;rowBytes_=rowSize;sensorBytes_=sensorSize;staged_=true;return true;
        }catch(...){reset();return false;} // Reuse failure cannot break collection.
    }
    // Borrowed only by the sole parser until this staged parse finishes.
    // Neither commit nor packet restore changes the owned byte buffer.
    const unsigned char* stagedRows()const noexcept{
        return staged_&&bytes_?bytes_.get():nullptr;
    }
    void commit(const Packet& packet)noexcept{
        try{if(staged_)packet_=packet;}catch(...){reset();}
    }
    std::size_t retainedBytes()const noexcept{return capacity_;}
    bool hasPacket()const noexcept{return packet_.has_value();}
};
}
