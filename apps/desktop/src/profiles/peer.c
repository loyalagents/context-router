// Dedicated macOS stdio relay. No model, user configuration or storage APIs.
// The private install path and audit token identify this pair, not a chat.
#define _DARWIN_C_SOURCE
#include <errno.h>
#include <arpa/inet.h>
#include <fcntl.h>
#include <libproc.h>
#include <limits.h>
#include <poll.h>
#include <sandbox.h>
#include <signal.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/resource.h>
#include <sys/socket.h>
#include <sys/stat.h>
#include <sys/un.h>
#include <time.h>
#include <unistd.h>

static void require(int ok) { if (!ok) _exit(70); }

static void peer(int fd, const char *expected) {
    uid_t uid;
    gid_t gid;
    audit_token_t token;
    socklen_t size = sizeof(token);
    char actual[PROC_PIDPATHINFO_MAXSIZE];
    require(!getpeereid(fd, &uid, &gid) && uid == getuid());
    require(!getsockopt(fd, SOL_LOCAL, LOCAL_PEERTOKEN, &token, &size));
    require(size == sizeof(token));
    require(proc_pidpath_audittoken(&token, actual, sizeof(actual)) > 0);
    require(!strcmp(actual, expected));
}

static void sibling(char *out, const char *name) {
    char self[PROC_PIDPATHINFO_MAXSIZE];
    struct stat st;
    require(proc_pidpath(getpid(), self, sizeof(self)) > 0);
    char *last = strrchr(self, '/');
    require(last != NULL);
    *last = 0;
    require(!lstat(self, &st) && S_ISDIR(st.st_mode) &&
            st.st_uid == getuid() && (st.st_mode & 07777) == 0700);
    int n = snprintf(out, PATH_MAX, "%s/%s", self, name);
    require(n > 0 && n < PATH_MAX);
}

#ifdef VERIFY_PEER
int main(int argc, char **argv) {
    if (argc == 1) {
        char expected[PATH_MAX];
        sibling(expected, "relay");
        peer(0, expected);
    } else {
        require(argc == 2 && !strcmp(argv[1], "clock"));
        struct timespec now;
        require(!clock_gettime(CLOCK_MONOTONIC, &now));
        printf("%lld\n",(long long)now.tv_sec*1000+now.tv_nsec/1000000);
    }
    return 0;
}
#else
static void confine(void) {
    // After connecting, only copy bytes on already-open descriptors.
#pragma clang diagnostic push
#pragma clang diagnostic ignored "-Wdeprecated-declarations"
    require(!sandbox_init("(version 1)(deny default)", 0, NULL));
#pragma clang diagnostic pop
    // Fail closed even if an unexpected inherited policy reports success.
    errno = 0;
    require(open("/", O_RDONLY) < 0 && errno == EPERM);
    errno = 0;
    int probe = socket(AF_INET, SOCK_STREAM, 0);
    if (probe == -1) require(errno == EPERM);
    else {
        struct sockaddr_in loop = {.sin_family = AF_INET};
        loop.sin_addr.s_addr = htonl(INADDR_LOOPBACK);
        require(connect(probe,(struct sockaddr *)&loop,sizeof(loop)) < 0 && errno == EPERM);
        close(probe);
    }
}

static int forward(int from, int to) {
    char bytes[4096];
    ssize_t n = read(from, bytes, sizeof(bytes));
    if (n <= 0) return 0;
    // No unbounded queue behind an unresponsive client.
    alarm(2);
    for (ssize_t sent = 0; sent < n;) {
        ssize_t m = write(to, bytes + sent, n - sent);
        require(m > 0);
        sent += m;
    }
    alarm(0);
    return 1;
}

int main(int argc, char **argv) {
    (void)argv;
    require(argc == 1);
    require(!setrlimit(RLIMIT_CORE, &(struct rlimit){0,0}));
    for (int i=0; i<2; i++) {
        struct stat st;
        require(!fstat(i, &st));
        if (S_ISFIFO(st.st_mode)) continue;
        // Node also uses local socketpairs for child stdio. Never inherit
        // an already connected IP stream through either descriptor.
        struct sockaddr_storage address;
        int kind = 0;
        socklen_t len = sizeof(address), size = sizeof(kind);
        require(S_ISSOCK(st.st_mode));
        require(!getpeername(i, (struct sockaddr *)&address, &len));
        require(address.ss_family == AF_UNIX);
        require(!getsockopt(i, SOL_SOCKET, SO_TYPE, &kind, &size));
        require(kind == SOCK_STREAM);
    }
    struct proc_fdinfo files[1024];
    int n = proc_pidinfo(getpid(), PROC_PIDLISTFDS, 0, files, sizeof(files));
    require(n > 0 && n < (int)sizeof(files));
    for (size_t i = 0; i < n/sizeof(files[0]); ++i)
        if (files[i].proc_fd >= 2) require(!close(files[i].proc_fd));
    signal(SIGPIPE, SIG_IGN);
    signal(SIGALRM, SIG_DFL);
    sigset_t mask;
    sigemptyset(&mask);
    require(!sigprocmask(SIG_SETMASK, &mask, NULL));
    char endpoint[PATH_MAX], expected[PATH_MAX];
    sibling(endpoint, "endpoint");
    sibling(expected, "node");
    struct sockaddr_un addr = {.sun_family=AF_UNIX};
    require(strlcpy(addr.sun_path,endpoint,sizeof(addr.sun_path)) < sizeof(addr.sun_path));
    int fd = socket(AF_UNIX, SOCK_STREAM, 0);
    require(fd >= 2);
    alarm(3);
    require(!connect(fd,(struct sockaddr *)&addr,sizeof(addr)));
    peer(fd, expected);
    alarm(0);
    confine();
    struct pollfd watch[]={{0,POLLIN,0},{fd,POLLIN,0}};
    for (;;) {
        if (poll(watch,2,1200000) <= 0) break;
        if ((watch[0].revents | watch[1].revents) & (POLLERR|POLLHUP|POLLNVAL)) break;
        if (watch[0].revents && !forward(0,fd)) break;
        if (watch[1].revents && !forward(fd,1)) break;
    }
    return 0;
}
#endif
