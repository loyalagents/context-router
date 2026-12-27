// Test-only entry. Each sealed copy admits just its own new synthetic instance.
#import "hcp.h"
#import "package.h"
#import <sandbox.h>
#include <string.h>

int main(int argc, const char **argv) {
  if (argc != 4 || strcmp(argv[1], "hcp-demo") || strcmp(argv[3], TEST_INSTANCE))
    return 64;
#pragma clang diagnostic push
#pragma clang diagnostic ignored "-Wdeprecated-declarations"
  if (sandbox_init(RECOVERY_POLICY, 0, NULL) != 0) return 65;
#pragma clang diagnostic pop
  @autoreleasepool {
    @try {
      NSString *bundle = CRBundleRoot();
      NSString *profile = [bundle stringByAppendingPathComponent:@"Contents/Resources/desktop/hcp/profile.json"];
      NSData *offline = [@"{\"offline\":true,\"localReview\":true}" dataUsingEncoding:NSUTF8StringEncoding];
      if (![CRReadData(profile, 1024, NO) isEqual:offline]) return 66;
      return CRRunHCP(bundle, argc, argv);
    } @catch (NSException *error) {
      (void)error;
      return 1;
    }
  }
}
