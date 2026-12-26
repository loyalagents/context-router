// Exercise the real supervisor callbacks without creating a GUI or host.
#import <AppKit/AppKit.h>
#include <assert.h>
@interface WindowStub:NSObject
@property NSString *stringValue,*string;
@property BOOL enabled,stopped,woken,attached;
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
#import "hcp.m"
@interface SupervisorStub:CRHCP
@property int approvals;
@end
@implementation SupervisorStub
-(BOOL)ownsMarker{return YES;}
-(void)send:(NSString*)action value:(NSString*)text{(void)text;if([action isEqual:@"approve"])self.approvals++;}
@end
static SupervisorStub *subject(void){
 SupervisorStub *s=[SupervisorStub new];
 s.generation=@"generation";s.authorized=YES;
 s.history=(id)[WindowStub new];s.question=(id)[WindowStub new];s.credential=(id)[WindowStub new];
 [s setValue:@(-1) forKey:@"secret"];[s setValue:@(-1) forKey:@"control"];[s setValue:@(-1) forKey:@"lock"];
 return s;
}
int main(void){@autoreleasepool{
 application=[WindowStub new];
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
 int p[2];pair(p);[s setValue:@(p[0]) forKey:@"secret"];[s setValue:@YES forKey:@"reserved"];
 s.credential.stringValue=@"synthetic-test-only-credential";
 NSDictionary *reservation=@{@"generation":s.generation,@"kind":@"reserved",@"message":@""};
 [s receive:reservation];
 char buffer[64]={0};
 assert(read(p[1],buffer,sizeof buffer)==30 && !strcmp(buffer,"synthetic-test-only-credential"));
 assert(read(p[1],buffer,sizeof buffer)==0 && !s.credential.stringValue.length);close(p[1]);
 BOOL rejected=NO;@try{[s receive:reservation];}@catch(NSException *e){(void)e;rejected=YES;}assert(rejected);
 s.history.string=@"question";[s setValue:@YES forKey:@"cancelled"];
 [s receive:@{@"generation":s.generation,@"kind":@"answer",@"message":@"late"}];
 assert(!s.history.string.length);
 [s finish:YES];
 assert(application.woken);
 return 0;
}}
