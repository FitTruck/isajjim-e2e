# Builds Isajjim-Backend from source (build context = the backend repository).
FROM eclipse-temurin:17-jdk AS build
WORKDIR /src
COPY . .
RUN --mount=type=cache,target=/root/.gradle \
    ./gradlew --no-daemon bootJar -x test

FROM eclipse-temurin:17-jre
ENV TZ=Asia/Seoul
COPY --from=build /src/build/libs/isajjim.jar /app.jar
USER 10001:10001
ENTRYPOINT ["java", "-jar", "/app.jar"]
