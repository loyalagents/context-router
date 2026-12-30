#include <ifaddrs.h>
#include <arpa/inet.h>
#include <sys/socket.h>
#include <sys/poll.h>
#include <errno.h>
#include <net/if.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>
#define LIMIT 512
typedef struct { struct sockaddr_storage value; } Address;
static int same(const void *a,const void *b){return memcmp(a,b,sizeof(Address));}
static int snapshot(Address *out){
 struct ifaddrs *list;
 if(getifaddrs(&list))return -1;
 int count=0;
 for(struct ifaddrs *p=list;p;p=p->ifa_next){
  struct sockaddr *a=p->ifa_addr;
  if(!a || !(p->ifa_flags&IFF_UP) || (a->sa_family!=AF_INET && a->sa_family!=AF_INET6))continue;
  if(a->sa_family==AF_INET && ((struct sockaddr_in *)a)->sin_addr.s_addr==htonl(INADDR_LOOPBACK))continue;
  if(count==LIMIT || a->sa_len>sizeof(Address))exit(1);
  memset(out+count,0,sizeof(Address));
  memcpy(out+count,a,a->sa_len);count++;
 }
 freeifaddrs(list);qsort(out,count,sizeof(Address),same);
 return count;
}
static int occupy(struct sockaddr *address,int port){
 int family=address->sa_family,yes=1;
 if(family==AF_INET)((struct sockaddr_in*)address)->sin_port=htons(port);
 else ((struct sockaddr_in6*)address)->sin6_port=htons(port);
 for(int k=0;k<=3;++k){
  int fd=socket(family,SOCK_STREAM,0);
  if(fd<0)return 11;
  if(family==AF_INET6&&setsockopt(fd,IPPROTO_IPV6,IPV6_V6ONLY,&yes,sizeof yes))return 12;
  if((k&1)&&setsockopt(fd,SOL_SOCKET,SO_REUSEADDR,&yes,sizeof yes))return 13;
  if((k&2)&&setsockopt(fd,SOL_SOCKET,SO_REUSEPORT,&yes,sizeof yes))return 14;
  int r=bind(fd,address,address->sa_len);
  if(!k){if(r)return 15;continue;}
  if(!r||errno!=EADDRINUSE)return 16;
  close(fd);
 }
 return 0;
}
int main(int argc,char** argv){
 if(argc<2)return 2;
 Address initial[LIMIT],next[LIMIT];
 int count=snapshot(initial);
 if(count<=0)return 3;
 int unique=0;
 for(int i=0;i<count;++i){
  if(i>0&&!same(initial+i,initial+i-1))continue;
  for(int j=1;j<argc;++j){
   Address x=initial[i];
   int result=occupy((struct sockaddr*)&x,atoi(argv[j]));
   if(result)return result;
   ++unique;
  }
 }
 printf("ready %d\n",unique);fflush(stdout);
 struct pollfd ctl={.fd=0,.events=POLLIN};
 for(;;){
  int status=poll(&ctl,1,50);
  if(status<0)return 5;
  if(count!=snapshot(next)||memcmp(initial,next,sizeof(Address)*count))return 6;
  if(status>0)return 0;
 }
}
