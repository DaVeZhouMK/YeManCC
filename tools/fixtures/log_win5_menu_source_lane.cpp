#include "log_frequency_policy.h"
#include "json.hpp"

int main() {
    using nlohmann::json;
    using namespace ymcc::logging;
    const auto lane = [](const json& row, bool detail) {
        return nativeLane(true, win5MenuSourceIsDetail(row), detail);
    };
    const json admitted={{"admitted",true},{"portKind",0},{"readOnly",true}};
    if(lane(admitted,false)!=NativeLane::suppressed || lane(admitted,true)!=NativeLane::detail)return 1;
    for(int port : {-1,1}) {
        const json refused={{"admitted",false},{"portKind",port},{"readOnly",true}};
        if(lane(refused,false)!=NativeLane::event || lane(refused,true)!=NativeLane::event)return 2;
    }
    for(const auto& edit : {json{{"admitted",1}},json{{"portKind",0.0}},json{{"portKind",1}},
                            json{{"readOnly",false}},json{{"readOnly",1}}}) {
        json invalid=admitted;
        invalid.update(edit);
        if(lane(invalid,false)!=NativeLane::event)return 3;
    }
    return lane(json::object(),false)==NativeLane::event ? 0 : 4;
}
