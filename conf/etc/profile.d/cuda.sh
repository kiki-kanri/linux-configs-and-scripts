# shellcheck shell=sh

# The CUDA toolkit does not put its commands on PATH. Its libraries need nothing here: the installer registers them
# in /etc/ld.so.conf.d.
if [ -d /usr/local/cuda/bin ]; then
    export CUDA_HOME=/usr/local/cuda
    case ":${PATH}:" in
    *":${CUDA_HOME}/bin:"*) ;;
    *) PATH="${CUDA_HOME}/bin:${PATH}" ;;
    esac
fi
