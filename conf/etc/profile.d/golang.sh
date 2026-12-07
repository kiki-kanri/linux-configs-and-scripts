# shellcheck shell=sh

# Where `go install` puts a user's commands unless GOBIN or GOPATH say otherwise.
case ":${PATH}:" in
*":${HOME}/go/bin:"*) ;;
*) PATH="${HOME}/go/bin:${PATH}" ;;
esac
