#import "envelope.h"
#include <sys/file.h>
#include <sys/wait.h>
#include <fcntl.h>
#include <unistd.h>
#include <errno.h>
#include <stdio.h>
static NSString *root,*variant;
static int calls;
static pid_t contender=-1;
static int releaseFD=-1;
static double before;
static BOOL contended,acquired;
static void releaseContender(void){
  if(releaseFD>=0){close(releaseFD);releaseFD=-1;}
}
// Only envelope.m is compiled with flock renamed to this test wrapper.
int CRTestFlock(int fd,int operation){
  if(++calls==2){
    int ready[2],release[2];if(pipe(ready)||pipe(release))CRFail();contender=fork();if(contender<0)CRFail();
    if(!contender){
      close(ready[0]);close(release[1]);close(fd);
      int held=open([root stringByAppendingPathComponent:@"owner.lock"].fileSystemRepresentation,O_RDWR);
      if(held<0||flock(held,LOCK_EX|LOCK_NB))_exit(2);
      if([variant isEqual:@"inode"]){NSString *lock=[root stringByAppendingPathComponent:@"owner.lock"];if(unlink(lock.fileSystemRepresentation))_exit(3);int replacement=open(lock.fileSystemRepresentation,O_CREAT|O_EXCL|O_RDWR,0600);if(replacement<0)_exit(4);close(replacement);}
      if([variant isEqual:@"journal"]){NSString *file=[root stringByAppendingPathComponent:@"owner.json"];NSMutableDictionary *j=[CRReadJSON(file,16384,YES) mutableCopy];j[@"generation"]=CRRandom(16);CRAtomicJSON(file,j);}
      if(write(ready[1],"x",1)!=1)_exit(5);close(ready[1]);
      // EOF releases the lock even if the test driver dies.
      char byte;ssize_t n;
      do{n=read(release[0],&byte,1);}while(n<0&&errno==EINTR);
      close(release[0]);close(held);_exit(n==0?0:6);
    }
    close(release[0]);releaseFD=release[1];
    close(ready[1]);char byte;if(read(ready[0],&byte,1)!=1)CRFail();close(ready[0]);
  }
  int result=flock(fd,operation),error=errno;
  if(contender>0){
    if(result==0)acquired=YES;
    else if(error==EWOULDBLOCK||error==EAGAIN){
      contended=YES;
      // Keep the transient retry interval, but require a real blocked attempt.
      if(![variant isEqual:@"persistent"]&&(![variant isEqual:@"transient"]||NSProcessInfo.processInfo.systemUptime-before>=0.1))releaseContender();
    }
  }
  errno=error;return result;
}
int main(int argc,const char *argv[]){@autoreleasepool{@try{
  if(argc!=3)CRFail();root=[NSString stringWithUTF8String:argv[1]];variant=[NSString stringWithUTF8String:argv[2]];
  CREnvelope *owner=[[CREnvelope alloc] initWithRoot:root allowFresh:YES];[owner beginRole:@"prepare" operation:@"initialize" store:owner.installation[@"selectedStore"]];
  BOOL completed=NO;before=NSProcessInfo.processInfo.systemUptime;
  @try{[owner finishOutcome:@"ok"];completed=YES;}@catch(NSException *e){(void)e;}
  releaseContender();
  double elapsed=NSProcessInfo.processInfo.systemUptime-before;int status;if(contender<=0||waitpid(contender,&status,0)!=contender||status)CRFail();
  printf("{\"completed\":%s,\"elapsed\":%.6f,\"contended\":%s,\"acquired\":%s}\n",completed?"true":"false",elapsed,contended?"true":"false",acquired?"true":"false");return 0;
}@catch(NSException *e){(void)e;return 1;}}}
