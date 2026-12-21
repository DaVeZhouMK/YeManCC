#include <windows.h>
#include <shellapi.h>
#include <cstdio>
#include <thread>
#include <atomic>
#include "../native/native_foreground_source_policy.h"
using namespace ymcc::nativeForeground;
static std::atomic<unsigned> cases,failed;
void verify(int seed){
 for(auto vendor:{"","Micro-Star","ASUSTeK COMPUTER INC.","GPD","GPD ASUSTEK MICRO-STAR","not a vendor"}){
  for(std::string model:{"","ROG Xbox Ally X RC73XA_RC73XA","RC73XA","rc73ya","RC71L","RC72LA","G1618-04","WIN2","MS-1T91","MS-1T42","MS-1T52","MS-1T8K","MS-1T41","G1619-05","G1617-02"}){
   for(auto suffix:{"","X","-","_"," ","!"}){
    for(unsigned size:{0,1,80,89,90,95,96,97,128}){
     std::string v=vendor,b=std::string(size,seed%2?' ':'\0')+model+suffix;
     for(int n=0;n<6;n++){
      if(n==2)v+=std::string(size,'x');
      if(n==4 && !b.empty())b.back()='X';
      if(currentMachineProfile(v,b)!=machineProfile(v,b))++failed;
      ++cases;
     }
    }
   }
  }
 }
}
__declspec(noinline) unsigned run(Profile(*fn)(const std::string&,const std::string&),const std::string& v,const std::string& b){
 unsigned x=0;for(int i=0;i<100000;i++)x+=static_cast<unsigned>(fn(v,b));return x;
}
int main(int argc,char**argv){
 FILE* out=stdout;
 if(argc==2){
  std::string token=argv[1];if(token.size()!=16||token.find_first_not_of("0123456789abcdef")!=std::string::npos)return 1;
  if(fopen_s(&out,("roles-"+token+".txt").c_str(),"wx"))return 2;
 }
 std::thread a(verify,1),b(verify,2);verify(3);a.join();b.join();
 fprintf(out,"checks %u failed %u\n",cases.load(),failed.load());
 if(failed)return 3;
 for(auto model:{"ROG Xbox Ally X RC73XA_RC73XA","RC73XA","RC73XA_RC73XA"}){
  const std::string board=model,vendor="ASUSTeK COMPUTER INC.";
  for(int i=0;i<8;i++){
   bool cached=i%4==1||i%4==2;
   ULONG64 x,y;QueryThreadCycleTime(GetCurrentThread(),&x);
   unsigned sum=run(cached?currentMachineProfile:machineProfile,vendor,board);
   QueryThreadCycleTime(GetCurrentThread(),&y);
   if(sum!=100000*unsigned(machineProfile(vendor,board)))return 4;
   fprintf(out,"%s,%d,%u,%llu\n",model,cached,sum,y-x);
  }
 }
 if(out!=stdout)fclose(out);
 return 0;
}
