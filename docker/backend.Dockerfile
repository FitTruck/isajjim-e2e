# Builds Isajjim-Backend from source (build context = the backend repository).
FROM eclipse-temurin:17-jdk AS build
WORKDIR /src
# Dependencies get their own layer, so CI can reuse it from the build cache
# until build.gradle, settings.gradle or the wrapper change.
COPY gradlew settings.gradle build.gradle ./
COPY gradle gradle
RUN sh gradlew --no-daemon --quiet dependencies > /dev/null
COPY . .
RUN sh gradlew --no-daemon bootJar -x test

FROM eclipse-temurin:17-jre
ENV TZ=Asia/Seoul
COPY --from=build /src/build/libs/isajjim.jar /app.jar
USER 10001:10001
ENTRYPOINT ["java", "-jar", "/app.jar"]
