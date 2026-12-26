#import "hcp.h"
#import "process.h"
#import <AppKit/AppKit.h>
#include <signal.h>
#include <sys/socket.h>
#include <sys/stat.h>
#include <sys/file.h>
#include <sys/wait.h>
#include <fcntl.h>
#include <unistd.h>
#include <spawn.h>

static volatile sig_atomic_t interrupted;
static void onSignal(int number){(void)number;interrupted=1;}
static void closeFD(int *fd){if(*fd>=0){close(*fd);*fd=-1;}}
static void nonblock(int fd){int flags=fcntl(fd,F_GETFL);if(flags<0||fcntl(fd,F_SETFL,flags|O_NONBLOCK))CRFail();}
static void pair(int p[2]){
 int raw[2];if(socketpair(AF_UNIX,SOCK_STREAM,0,raw))CRFail();
 for(int i=0;i<2;i++){p[i]=fcntl(raw[i],F_DUPFD_CLOEXEC,30);close(raw[i]);if(p[i]<0)CRFail();}
}
static void sendRecord(int fd,NSDictionary *v){
 NSMutableData *bytes=[[NSJSONSerialization dataWithJSONObject:v options:0 error:nil] mutableCopy];
 if(!bytes||bytes.length>16383)CRFail();
 [bytes appendBytes:"\n" length:1];
 if(!CRWriteBounded(fd,bytes,CRLifecycleNow()+2))CRFail();
}
static pid_t launch(NSString *resources,NSArray<NSString*> *args,NSDictionary<NSNumber*,NSNumber*> *fds){
 posix_spawn_file_actions_t actions;posix_spawnattr_t attrs;
 if(posix_spawn_file_actions_init(&actions)||posix_spawnattr_init(&attrs)||
 posix_spawnattr_setflags(&attrs,POSIX_SPAWN_CLOEXEC_DEFAULT|POSIX_SPAWN_SETPGROUP)||
 posix_spawnattr_setpgroup(&attrs,0)||posix_spawn_file_actions_addchdir_np(&actions,resources.fileSystemRepresentation))CRFail();
 for(NSNumber *target in fds)if(posix_spawn_file_actions_adddup2(&actions,[fds[target] intValue],target.intValue))CRFail();
 NSString *node=[resources stringByAppendingPathComponent:@"bin/node"];
 char *argv[14]={(char*)node.fileSystemRepresentation,"--no-global-search-paths"};
 if(args.count>10)CRFail();
 for(NSUInteger i=0;i<args.count;i++)argv[i+2]=(char*)args[i].UTF8String;
 char *env[]={"PATH=","LANG=C","NODE_ENV=production","DO_NOT_TRACK=1",NULL};
 pid_t pid=0;int result=posix_spawn(&pid,argv[0],&actions,&attrs,argv,env);
 posix_spawn_file_actions_destroy(&actions);posix_spawnattr_destroy(&attrs);
 if(result||pid<=0)CRFail();return pid;
}
static BOOL reap(pid_t *pid,int *status){
 if(*pid<=0)return NO;
 pid_t p;
 do{p=waitpid(*pid,status,WNOHANG);}while(p<0&&errno==EINTR);
 if(p==0)return NO;
 if(p!=*pid){*pid=0;CRFail();}
 *pid=0;return YES;
}
static void stopChild(pid_t *pid,double seconds){
 if(*pid<=0)return;
 int status;
 if(reap(pid,&status))return;
 kill(*pid,SIGTERM);
 double deadline=CRLifecycleNow()+seconds;
 while(CRLifecycleNow()<deadline){if(reap(pid,&status))return;usleep(10000);}
 if(*pid>0){kill(*pid,SIGKILL);while(waitpid(*pid,&status,0)<0&&errno==EINTR){}*pid=0;}
}
static NSString *entry(NSString *file){
 return [@"desktop/hcp/apps/desktop/runtime/hcp/" stringByAppendingString:file];
}
@interface CRHCP : NSObject<NSApplicationDelegate,NSWindowDelegate>
@property NSString *resources,*root,*generation,*mode;
@property BOOL offline,authorized;
@property NSButton *connect;
@property NSString *packageId;
@property NSStatusItem *item;
@property NSWindow *window;
@property NSTextField *question,*status;
@property NSTextView *history;
@property NSSecureTextField *credential;
@property NSTimer *timer;
@property NSAlert *review;
@property NSTimeInterval reviewExpires;
@property int result;
-(void)run;
@end
@implementation CRHCP {
 pid_t _controller,_host;
 int _control,_secret,_channels[2][2],_lock;
 int _launches;
 NSString *_retry;
 BOOL _drained,_stopping,_stopped,_endHost,_handledTerm,_starting,_reserved,_cancelled,_ready;
 double _deadline,_hostDeadline;
 CRFrames *_frames;
}
-(BOOL)ownsMarker{
 struct stat before,current;
 NSString *file=[self.root stringByAppendingPathComponent:@"supervisor.active"];
 return _lock>=0&&!fstat(_lock,&before)&&!lstat(file.fileSystemRepresentation,&current)&&S_ISREG(current.st_mode)&&current.st_uid==getuid()&&(current.st_mode&07777)==0600&&before.st_dev==current.st_dev&&before.st_ino==current.st_ino&&before.st_nlink==1;
}
-(void)enableConnect:(BOOL)yes{
 if(self.offline)return;
 BOOL enabled=yes&&_ready&&self.authorized&&!_reserved&&!_cancelled&&!_stopping&&_secret>=0;
 self.connect.enabled=enabled;self.credential.enabled=enabled;
 [self.item.menu itemWithTitle:@"Connect Claude Code"].enabled=enabled;
 if(!enabled&&!_reserved)self.credential.stringValue=@"";
}
-(void)start{
 umask(0077);
 if([self.mode isEqual:@"create"]&&mkdir(self.root.fileSystemRepresentation,0700))CRFail();
 struct stat s;
 if(lstat(self.root.fileSystemRepresentation,&s)||!S_ISDIR(s.st_mode)||s.st_uid!=getuid()||(s.st_mode&07777)!=0700)CRFail();
 self.packageId=CRSHA256(CRReadData([self.resources stringByAppendingPathComponent:@"package-manifest.json"],32*1024*1024,NO));
 if([self.mode isEqual:@"open"]){
   NSDictionary *record=CRReadJSON([self.root stringByAppendingPathComponent:@"instance/instance.json"],4096,YES);
   if(![record[@"binding"] isEqual:@{@"offline":@(self.offline),@"packageId":self.packageId}])CRFail();
 }
 int dir=open(self.root.fileSystemRepresentation,O_DIRECTORY|O_NOFOLLOW|O_RDONLY|O_CLOEXEC);
 if(dir<0)CRFail();
 _lock=openat(dir,"supervisor.active",O_CREAT|O_EXCL|O_RDWR|O_CLOEXEC|O_NOFOLLOW,0600);
 if(_lock<0||flock(_lock,LOCK_EX|LOCK_NB)||fsync(dir))CRFail();close(dir);
 int pipe[2],secret[2];pair(pipe);pair(secret);_control=pipe[0];_secret=secret[0];
 nonblock(_control);nonblock(_secret);
 int nullFD=open("/dev/null",O_RDWR|O_CLOEXEC);if(nullFD<0)CRFail();
 NSMutableDictionary *fds=[@{@0:@(pipe[1]),@1:@(pipe[1]),@2:@(nullFD),@7:@(secret[1])} mutableCopy];
 int other[4];
 for(int i=0;i<4;i++){int p[2];pair(p);_channels[i/2][i%2]=p[0];other[i]=p[1];fds[@(8+i)]=@(p[1]);}
 self.generation=NSUUID.UUID.UUIDString;
 _controller=launch(self.resources,@[entry(@"controller.mjs"),self.mode,[self.root stringByAppendingPathComponent:@"instance"],self.generation,self.authorized?@"authorized":@"inspect",self.packageId],fds);
 close(pipe[1]);close(secret[1]);close(nullFD);
 for(int i=0;i<4;i++)close(other[i]);
 _frames=[CRFrames new];_deadline=CRLifecycleNow()+60;_starting=YES;
}
-(void)send:(NSString*)action value:(NSString*)text{
 if(_stopping||_controller<=0)return;
 sendRecord(_control,@{@"generation":self.generation,@"action":action,@"text":text?:@""});
}
-(void)dismissReview{
 NSAlert *sheet=self.review;self.review=nil;
 if(sheet.window.sheetParent==self.window&&self.window)[self.window endSheet:sheet.window];
}
-(void)clearChat{self.history.string=@"";self.question.stringValue=@"";}
-(void)quit{
 if(_stopping)return;
 _stopping=YES;[self dismissReview];[self clearChat];_reserved=NO;[self enableConnect:NO];_deadline=CRLifecycleNow()+55;
 closeFD(&_secret);
 if(_controller>0)sendRecord(_control,@{@"generation":self.generation,@"action":@"quit",@"text":@""});
}
-(void)launchHost:(NSDictionary*)v{
 if(![self ownsMarker]||![v[@"expires"] isKindOfClass:NSNumber.class])CRFail();
 if(_host||_launches>=2||!CRInteger(v[@"index"],_launches,_launches)||(!self.offline&&!self.authorized))CRFail();
 if(_cancelled||_stopping||[v[@"expires"] doubleValue]<=[NSDate date].timeIntervalSince1970*1000){
  int index=_launches++;
  closeFD(&_channels[index][0]);closeFD(&_channels[index][1]);
  sendRecord(_control,@{@"action":@"suppressed",@"generation":self.generation,@"text":@(index).stringValue});
  return;
 }
 closeFD(&_secret);
 int config[2];pair(config);nonblock(config[0]);
 int *fds=_channels[_launches++];
 _endHost=NO;_handledTerm=NO;
 _host=launch(self.resources,@[entry(@"host.mjs"),self.authorized?@"authorized":@"inspect"],@{@0:@(fds[0]),@1:@(fds[0]),@2:@(fds[1]),@3:@(config[1])});
 closeFD(&fds[0]);closeFD(&fds[1]);close(config[1]);
 sendRecord(config[0],v[@"config"]);close(config[0]);
}
-(void)collectHost{
 int status;
 if(!reap(&_host,&status))return;
 BOOL normal=WIFEXITED(status)&&WEXITSTATUS(status)==0;
 BOOL terminated=_endHost&&WIFSIGNALED(status)&&WTERMSIG(status)==SIGTERM;
 // The pinned host catches TERM and exits normally with 128 + SIGTERM.
 // Only a successful, owned TERM for this launch enables that convention.
 BOOL handled=_endHost&&_handledTerm&&WIFEXITED(status)&&WEXITSTATUS(status)==128+SIGTERM;
 sendRecord(_control,@{@"action":normal||terminated||handled?@"exited":@"host-failed",@"generation":self.generation,@"text":@(_launches-1).stringValue});
}
// A sheet returns control to the supervisor timer even during user review.
-(void)presentReview:(NSAlert*)alert digest:(NSString*)digest expires:(NSTimeInterval)expires{
 if(_stopping||_stopped||_ready||self.review||expires<=[NSDate date].timeIntervalSince1970)CRFail();
 self.review=alert;self.reviewExpires=expires;
 NSString *generation=self.generation;
 __weak NSAlert *identity=alert;
 [alert beginSheetModalForWindow:self.window completionHandler:^(NSModalResponse response){
  @try{
   if(!self.review||self.review!=identity)return;
   self.review=nil;
   if(self->_stopping||self->_stopped)return;
   if(response!=NSAlertFirstButtonReturn||interrupted||[NSDate date].timeIntervalSince1970>=self.reviewExpires){[self quit];return;}
   if(![generation isEqual:self.generation]||![self ownsMarker])CRFail();
   self->_starting=YES;self->_deadline=CRLifecycleNow()+60;
   [self send:@"approve" value:digest];
  }@catch(NSException *e){(void)e;[self finish:NO];}
 }];
}
-(void)receive:(NSDictionary*)v{
 NSString *kind=v[@"kind"],*message=v[@"message"];
 if(![v[@"generation"] isEqual:self.generation]||![kind isKindOfClass:NSString.class]||![message isKindOfClass:NSString.class])CRFail();
 if([kind isEqual:@"launch"]){[self launchHost:v];return;}
 if([kind isEqual:@"stop-host"]){
  if(!CRInteger(v[@"index"],_launches-1,_launches-1))CRFail();
  [self collectHost];
  if(_host&&!_endHost){
   if(kill(_host,SIGTERM)!=0){[self collectHost];if(_host)CRFail();return;}
   _endHost=YES;_hostDeadline=CRLifecycleNow()+5;
   _handledTerm=CRInteger(v[@"termExit"],128+SIGTERM,128+SIGTERM);
  }
  return;
 }
 if([kind isEqual:@"retry"]){
  if(_retry||_ready||_launches||!_starting||![self.mode isEqual:@"open"]||
     ![@[@"Prerequisite unavailable",@"Provider port busy"] containsObject:message])CRFail();
  _retry=[message copy];
  return;
 }
 if([kind isEqual:@"drained"]){if(_host||_drained)CRFail();_drained=YES;return;}
 if([kind isEqual:@"reserved"]){
  if(_cancelled||_stopping)return;
  if(!_reserved||_secret<0||![self ownsMarker])CRFail();
  NSData *data=[self.credential.stringValue dataUsingEncoding:NSUTF8StringEncoding];
  _reserved=NO;[self enableConnect:NO];
  if(!data.length||data.length>8192||!CRWriteBounded(_secret,data,CRLifecycleNow()+2))CRFail();
  closeFD(&_secret);return;
 }
 if([kind isEqual:@"seal-secret"]){closeFD(&_secret);_reserved=NO;[self enableConnect:NO];return;}
 if([kind isEqual:@"ready"]){_ready=YES;[self enableConnect:YES];}
 if([kind isEqual:@"failed"])CRFail();
 if([kind isEqual:@"review"]||[kind isEqual:@"ready"])_starting=NO;
 if(self.offline){
  if([kind isEqual:@"answer"])return; // never retain conversation content in a receipt
  if(![@[@"status",@"ready",@"outcome",@"clear",@"receipt"] containsObject:kind])CRFail();
  fprintf(stdout,"%s\n",message.UTF8String);fflush(stdout);return;
 }
 if([kind isEqual:@"review"]){
  if(_stopping||!CRPattern(v[@"digest"],@"[a-f0-9]{64}"))CRFail();
  NSAlert *alert=[NSAlert new];alert.messageText=@"Approve these two synthetic demo memories?";
  alert.informativeText=message;[alert addButtonWithTitle:@"Approve fixture"];[alert addButtonWithTitle:@"Cancel"];
  if(![v[@"expires"] isKindOfClass:NSNumber.class])CRFail();
  [self presentReview:alert digest:v[@"digest"] expires:[v[@"expires"] doubleValue]/1000];return;
 }
 if([kind isEqual:@"clear"])[self clearChat];
 if([kind isEqual:@"answer"]||[kind isEqual:@"outcome"]){
  if(_cancelled||_stopping){[self clearChat];return;}
  self.history.string=[self.history.string stringByAppendingFormat:@"\n%@\n",message];
  [self.history scrollRangeToVisible:NSMakeRange(self.history.string.length,0)];
 }else self.status.stringValue=message;
}
-(void)finish:(BOOL)success{
 if(_stopped)return;_stopped=YES;
 [self.timer invalidate];[self dismissReview];[self clearChat];_reserved=NO;[self enableConnect:NO];closeFD(&_control);closeFD(&_secret);
 stopChild(&_host,5);stopChild(&_controller,3);
 for(int i=0;i<2;i++)for(int j=0;j<2;j++)closeFD(&_channels[i][j]);
 if(success&&_lock>=0){
  int dir=open(self.root.fileSystemRepresentation,O_DIRECTORY|O_NOFOLLOW|O_RDONLY|O_CLOEXEC);
  struct stat before,current;
  if(dir>=0&&!fstat(_lock,&before)&&!fstatat(dir,"supervisor.active",&current,AT_SYMLINK_NOFOLLOW)&&before.st_dev==current.st_dev&&before.st_ino==current.st_ino&&before.st_nlink==1&&!unlinkat(dir,"supervisor.active",0)&&!fsync(dir))self.result=_retry?2:0;
  if(dir>=0)close(dir);
 }
 closeFD(&_lock);
 if(self.result==2)fprintf(self.offline?stdout:stderr,"%s. Check prerequisites and port 19443 before reopening.\n",_retry.UTF8String);
 if(!self.offline){
  if(self.result==1)fprintf(stderr,"Demo stopped. Preserve this instance. No grant was automatically revoked.\n");
  [NSApp stop:nil];
  // stop: from an NSTimer takes effect only after an event is dispatched.
  [NSApp postEvent:[NSEvent otherEventWithType:NSEventTypeApplicationDefined location:NSZeroPoint
    modifierFlags:0 timestamp:0 windowNumber:0 context:nil subtype:0 data1:0 data2:0] atStart:YES];
 }
}
-(void)tick{
 @try{
 if(interrupted||(self.review&&[NSDate date].timeIntervalSince1970>=self.reviewExpires))[self quit];
 if(![self ownsMarker])CRFail();
 NSArray *batch=[_frames readFrom:_control];
 BOOL stopping=[[batch valueForKey:@"kind"] containsObject:@"stop-host"];
 for(NSDictionary *frame in batch){
   if(stopping&&[frame[@"kind"] isEqual:@"launch"])_cancelled=YES;
   [self receive:frame];
 }
 int status;
 [self collectHost];
 if(_host&&_endHost&&CRLifecycleNow()>=_hostDeadline){_handledTerm=NO;kill(_host,SIGKILL);_hostDeadline=INFINITY;}
 if(reap(&_controller,&status)){
  for(NSDictionary *frame in [_frames readFrom:_control])[self receive:frame];
  [self finish:(_frames.ended&&_drained&&!_host&&WIFEXITED(status)&&WEXITSTATUS(status)==0)];return;
 }
 if((_starting||_stopping)&&CRLifecycleNow()>_deadline)CRFail();
 }@catch(NSException *error){(void)error;[self finish:NO];}
}

-(void)act:(id)sender{
 @try{
 NSString *action=[sender representedObject];
 if([action isEqual:@"quit"]){[self quit];return;}
 if(!_ready||_stopping||_stopped)return;
 [NSApp activateIgnoringOtherApps:YES];[self.window makeKeyAndOrderFront:nil];
 if([action isEqual:@"connect"]){
 if(!self.connect.enabled||!_ready||!self.authorized||_secret<0||_reserved||_cancelled)return;
 NSUInteger size=[self.credential.stringValue lengthOfBytesUsingEncoding:NSUTF8StringEncoding];
 if(size<20||size>8192){self.credential.stringValue=@"";self.status.stringValue=@"Enter the trial credential first.";return;}
 _reserved=YES;[self enableConnect:NO];
 }
 if([action isEqual:@"cancel"]){
 _cancelled=YES;[self clearChat];_reserved=NO;[self enableConnect:NO];closeFD(&_secret);
 }
 if([action isEqual:@"send"]&&[self.question.stringValue lengthOfBytesUsingEncoding:NSUTF8StringEncoding]>2048){
 self.status.stringValue=@"Keep the synthetic question under 2,048 bytes.";return;
 }
 if([action isEqual:@"send"]){[self send:action value:self.question.stringValue];self.question.stringValue=@"";}
 else [self send:action value:@""];
 }@catch(NSException *e){(void)e;[self finish:NO];}
}
-(void)button:(NSButton*)b{
 if(b.tag==1||b.tag==2){self.question.stringValue=b.tag==1?@"Find my saved preference about a written summary and open the matching memory.":@"Check work context for my project codename.";return;}
 [self act:[self.item.menu itemWithTitle:b.title]];
}
-(void)windowWillClose:(NSNotification*)notification{(void)notification;[self quit];}
-(NSApplicationTerminateReply)applicationShouldTerminate:(NSApplication*)sender{(void)sender;[self quit];return NSTerminateCancel;}
-(void)sleep:(NSNotification*)note{(void)note;[self quit];}
-(void)interface{
 (void)[NSApplication sharedApplication];NSApp.delegate=self;
 self.item=[[NSStatusBar systemStatusBar] statusItemWithLength:NSVariableStatusItemLength];
 self.item.button.title=@"CR · HCP demo";NSMenu *menu=[[NSMenu alloc]initWithTitle:@"HCP demo"];
 for(NSArray *pair in @[@[@"Open HCP demo",@"memories"],@[@"Sign in",@"login"],@[@"Connect Claude Code",@"connect"],@[@"Send",@"send"],@[@"View this grant",@"grant"],@[@"View Activity",@"activity"],@[@"Prepare fresh check",@"prepare"],@[@"Check again",@"check"],@[@"Cancel",@"cancel"],@[@"Quit",@"quit"]]){
 NSMenuItem *item=[menu addItemWithTitle:pair[0] action:@selector(act:) keyEquivalent:@""];item.target=self;item.representedObject=pair[1];
 }
 menu.autoenablesItems=NO;self.item.menu=menu;
 self.window=[[NSWindow alloc]initWithContentRect:NSMakeRect(0,0,680,520) styleMask:NSWindowStyleMaskTitled|NSWindowStyleMaskClosable backing:NSBackingStoreBuffered defer:NO];
 self.window.title=@"Context Router · HCP demo";self.window.releasedWhenClosed=NO;self.window.delegate=self;
 NSView *content=self.window.contentView;
 NSTextField *notice=[NSTextField wrappingLabelWithString:@"Synthetic questions only. Do not enter personal information. Anthropic receives prompts, tool instructions, allowed results, errors and request metadata. Temporary preference reads only, up to 15 minutes. No project access. Revoke in Grants."];
 notice.frame=NSMakeRect(20,446,640,60);[content addSubview:notice];
 self.credential=[[NSSecureTextField alloc]initWithFrame:NSMakeRect(20,408,316,26)];
 self.credential.placeholderString=@"Private trial subscription credential";[content addSubview:self.credential];
 self.status=[NSTextField wrappingLabelWithString:@"Starting isolated provider…"];self.status.frame=NSMakeRect(20,346,640,54);[content addSubview:self.status];
 NSScrollView *scroll=[[NSScrollView alloc]initWithFrame:NSMakeRect(20,144,640,193)];scroll.hasVerticalScroller=YES;
 self.history=[[NSTextView alloc]initWithFrame:scroll.contentView.bounds];self.history.editable=NO;self.history.richText=NO;self.history.font=[NSFont systemFontOfSize:14];self.history.textContainerInset=NSMakeSize(10,10);scroll.documentView=self.history;[content addSubview:scroll];
 self.question=[[NSTextField alloc]initWithFrame:NSMakeRect(20,72,539,27)];self.question.placeholderString=@"Type a synthetic question";[content addSubview:self.question];
 NSArray *buttons=@[@"Sign in",@"Connect Claude Code",@"Preference",@"Work context",@"Send",@"View this grant",@"View Activity",@"Prepare fresh check",@"Check again",@"Cancel"];
 CGFloat rects[][3]={{344,406,96},{446,406,214},{16,106,132},{151,106,144},{565,70,99},{16,20,124},{139,20,111},{249,20,174},{421,20,119},{540,20,123}};
 for(NSUInteger i=0;i<buttons.count;i++){NSButton *b=[NSButton buttonWithTitle:buttons[i] target:self action:@selector(button:)];b.frame=NSMakeRect(rects[i][0],rects[i][1],rects[i][2],30);if(i==1)self.connect=b;b.tag=i==2?1:i==3?2:0;[content addSubview:b];}
 [self enableConnect:NO];self.credential.hidden=!self.authorized;
 [self.window center];[NSApp activateIgnoringOtherApps:YES];[self.window makeKeyAndOrderFront:nil];
 [NSWorkspace.sharedWorkspace.notificationCenter addObserver:self selector:@selector(sleep:) name:NSWorkspaceWillSleepNotification object:nil];
}
-(void)run{
 _lock=_control=_secret=-1;self.result=1;
 for(int i=0;i<2;i++)for(int j=0;j<2;j++)_channels[i][j]=-1;
 signal(SIGPIPE,SIG_IGN);signal(SIGTERM,onSignal);signal(SIGINT,onSignal);signal(SIGHUP,onSignal);
 @try{
 if(!self.offline)[self interface];[self start];
 if(self.offline){while(!_stopped){@autoreleasepool{[self tick];usleep(15000);}}}
 else {self.timer=[NSTimer timerWithTimeInterval:0.04 repeats:YES block:^(NSTimer *t){(void)t;[self tick];}];
 [NSRunLoop.mainRunLoop addTimer:self.timer forMode:NSRunLoopCommonModes];
 [NSRunLoop.mainRunLoop addTimer:self.timer forMode:NSModalPanelRunLoopMode];
 [NSApp run];}
 }@finally{[self finish:NO];}
}
@end
int CRRunHCP(NSString *bundle,int argc,const char **argv){
 if(argc<4||argc>5)CRFail();
 CRHCP *app=[CRHCP new];app.mode=[NSString stringWithUTF8String:argv[2]];app.root=[NSString stringWithUTF8String:argv[3]];
 if(![@[@"create",@"open"] containsObject:app.mode]||!CRPattern(app.root,@"/private/tmp/cr-hcp-[a-fA-F0-9-]{36}"))CRFail();
 app.resources=[bundle stringByAppendingPathComponent:@"Contents/Resources"];
 NSDictionary *profile=CRReadJSON([app.resources stringByAppendingPathComponent:@"desktop/hcp/profile.json"],1024,NO);
 if(!CRExact(profile,@[@"offline"])||CFGetTypeID((__bridge CFTypeRef)profile[@"offline"])!=CFBooleanGetTypeID())CRFail();
 app.offline=[profile[@"offline"] boolValue];
 if(argc==5){if(app.offline||strcmp(argv[4],"--approved-live-trial"))CRFail();app.authorized=YES;}
 [app run];return app.result;
}
