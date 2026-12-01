CXX ?= g++
CPPFLAGS ?=
CPPFLAGS += -I../include
CXXFLAGS ?= -O2 -std=c++11 -Wall -Wextra
LDFLAGS ?=
LDLIBS ?= -ldl

SOURCES = algorithm_client.cpp integration_example.cpp
HEADERS = algorithm_client.h integration_example.h ../include/sgcc_algorithm.h

all: integration_example

integration_example: $(SOURCES) $(HEADERS)
	$(CXX) $(CPPFLAGS) $(CXXFLAGS) $(SOURCES) $(LDFLAGS) $(LDLIBS) -o $@

clean:
	rm -f integration_example

.PHONY: all clean
