// Exercise the real supervisor callbacks without creating a GUI or host.
#import <AppKit/AppKit.h>
#import "package.h"
#include <assert.h>
@interface WindowStub:NSObject
@property NSString *stringValue,*string;
@property(getter=isEnabled) BOOL enabled;
@property BOOL stopped,woken,attached;
@property NSString *title;
@property(copy) void (^completion)(NSModalResponse);
@end
@implementation WindowStub
-(void)stop:(id)sender{(void)sender;self.stopped=YES;}
-(void)postEvent:(NSEvent*)event atStart:(BOOL)first{(void)first;self.woken=self.stopped&&event.type==NSEventTypeApplicationDefined;}
-(void)beginSheetModalForWindow:(NSWindow*)window completionHandler:(void (^)(NSModalResponse))callback{
 (void)window;self.attached=YES;self.completion=callback;
}
-(NSWindow*)window{return (NSWindow*)self;}
-(NSWindow*)sheetParent{return self.attached?(NSWindow*)self:nil;}
-(void)endSheet:(NSWindow*)sheet{assert(sheet==(NSWindow*)self);self.attached=NO;}
@end
static WindowStub *application;
#define NSApp ((NSApplication*)application)
// No file access in this stub. Argument rejection must precede even
// reading whether the profile is an automated or a manual one.
#define CRReadJSON(...) (abort(), (NSDictionary *)nil)
#import "hcp.m"
#undef CRReadJSON
@interface SupervisorStub:CRHCP
@property int approvals;
@end
@implementation SupervisorStub
-(BOOL)ownsMarker{return YES;}
-(void)send:(NSString*)action value:(NSString*)text{(void)text;if([action isEqual:@"approve"])self.approvals++;}
@end
static SupervisorStub *subject(void){
 SupervisorStub *s=[SupervisorStub new];
 s.generation=@"generation";s.localReview=YES;
 s.history=(id)[WindowStub new];s.connect=(id)[WindowStub new];
 [s setValue:@(-1) forKey:@"control"];[s setValue:@(-1) forKey:@"lock"];
 return s;
}
int main(void){@autoreleasepool{
 application=[WindowStub new];
 const char *argv[]={"runner","hcp-demo","create","/private/tmp/cr-hcp-00000000-0000-0000-0000-000000000000","--approved-live-trial",NULL};
 BOOL refused=NO;
 @try{CRRunHCP(@".",5,argv);}@catch(NSException *error){(void)error;refused=YES;}
 assert(refused);
 for(int mode=0;mode<3;mode++){
   SupervisorStub *s=subject();
   WindowStub *sheet=[WindowStub new];s.window=(id)sheet;
   [s presentReview:(id)sheet digest:@"test" expires:[NSDate date].timeIntervalSince1970+30];
   assert(sheet.attached&&sheet.completion);
   if(mode==1)[s quit];
   if(mode==2)[s setValue:@0 forKey:@"reviewExpires"];
   sheet.completion(NSAlertFirstButtonReturn);
   sheet.completion(NSAlertFirstButtonReturn);
   assert(s.approvals==(mode==0?1:0));
   if(mode==1)assert(!sheet.attached);
 }
 SupervisorStub *s=subject();
 [s receive:@{@"generation":s.generation,@"kind":@"ready",@"message":@"ready"}];
 assert(s.connect.enabled);
 s.steps=@{@"preference":(id)[WindowStub new],@"check":(id)[WindowStub new]};
 [s receive:@{@"generation":s.generation,@"kind":@"step",@"message":@"preference"}];
 assert(s.steps[@"preference"].enabled&&!s.steps[@"check"].enabled);
 for(NSString *kind in @[@"reserved",@"launch",@"stop-host"]){
   BOOL rejected=NO;
   @try{[s receive:@{@"generation":s.generation,@"kind":kind,@"message":@"",@"index":@0,@"expires":@0}];}
   @catch(NSException *e){(void)e;rejected=YES;}
   assert(rejected);
 }
 [s receive:@{@"generation":s.generation,@"kind":@"clear",@"message":@"revoked"}];
 assert(!s.connect.enabled&&!s.steps[@"preference"].enabled);
 s.history.string=@"question";[s setValue:@YES forKey:@"cancelled"];
 [s receive:@{@"generation":s.generation,@"kind":@"answer",@"message":@"late"}];
 assert(!s.history.string.length);
 [s finish:YES];
 assert(application.woken);
 return 0;
}}
