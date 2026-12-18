# Builds Isajjim-Backend from source (build context = the backend repository).
FROM eclipse-temurin:17-jdk AS build
WORKDIR /src
# Dependencies get their own layer, so CI can reuse it from the build cache
# until build.gradle, settings.gradle or the wrapper change.
COPY gradlew settings.gradle build.gradle ./
COPY gradle gradle
RUN sh gradlew --no-daemon --quiet dependencies > /dev/null
COPY . .
# The jar name differs between branches (isajjim.jar or isajjim-<version>.jar).
RUN sh gradlew --no-daemon bootJar -x test \
    && jars=$(find build/libs -name '*.jar' ! -name '*-plain.jar') \
    && test "$(echo "$jars" | wc -l)" -eq 1 && cp "$jars" /app.jar

FROM eclipse-temurin:17-jre
ENV TZ=Asia/Seoul
COPY --from=build /app.jar /app.jar
USER 10001:10001
ENTRYPOINT ["java", "-jar", "/app.jar"]
