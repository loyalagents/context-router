#include <errno.h>
#include <fcntl.h>
#include <string.h>
#include <unistd.h>

// Observe the kernel's result without changing what the command pump sees.
static ssize_t observeWrite(int fd,const void *bytes,size_t count){
  ssize_t result=write(fd,bytes,count);
  if(result<0&&errno==EPIPE&&memmem(bytes,count,"\"quit\"",6)){
    int marker=open(CR_EPIPE_MARKER,O_WRONLY|O_CREAT|O_EXCL,0600);
    if(marker>=0)close(marker);
    errno=EPIPE;
  }
  return result;
}

#define write observeWrite
#import "process.m"
#undef write
