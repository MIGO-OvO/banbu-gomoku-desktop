// Single dependent random load per cache line. No access to the engine process.
#include <algorithm>
#include <chrono>
#include <cstdint>
#include <cstdio>
#include <numeric>
#include <random>
#include <vector>

struct alignas(64) Line { uint32_t next; };
static_assert(sizeof(Line) == 64);

int main() {
    std::mt19937 rng(20270102);
    std::vector<unsigned> sizes{8,32,64,80,96,128,256,512};
    std::puts("rep,mib,loads,nsPerLoad,checksum");
    for (int rep=0; rep<3; ++rep) {
        std::shuffle(sizes.begin(),sizes.end(),rng);
        for (auto mib : sizes) {
            const unsigned count = mib * 16384;
            std::vector<Line> table(count);
            std::vector<unsigned> order(count);
            std::iota(order.begin(),order.end(),0);
            std::shuffle(order.begin(),order.end(),rng);
            for (unsigned i=0; i<count; ++i)
                table[order[i]].next = order[(i+1)%count];
            unsigned index=0;
            for (unsigned i=0; i<count; ++i) index=table[index].next;
            if (index!=0) return 1;
            const unsigned loads=std::max(4194304U,count)+831;
            auto start=std::chrono::steady_clock::now();
            for (unsigned i=0; i<loads; ++i) index=table[index].next;
            auto dt=std::chrono::steady_clock::now()-start;
            double ns=std::chrono::duration<double,std::nano>(dt).count()/loads;
            std::printf("%d,%u,%u,%.3f,%u\n",rep,mib,loads,ns,index);
        }
    }
}
