FROM node:22-bookworm-slim AS node
FROM jenkins/jenkins:lts-jdk21
USER root
RUN apt-get update && apt-get install -y --no-install-recommends libstdc++6 libatomic1 && rm -rf /var/lib/apt/lists/*
COPY --from=node /usr/local/bin/node /usr/local/bin/node
COPY demo.groovy /usr/share/jenkins/ref/init.groovy.d/demo.groovy
USER jenkins
ENV JAVA_OPTS="-Djenkins.install.runSetupWizard=false -Xmx512m"
