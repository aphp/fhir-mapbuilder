package fr.aphp.mapbuilder;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;
import org.springframework.boot.context.properties.EnableConfigurationProperties;

@SpringBootApplication
@EnableConfigurationProperties
public class MatchBoxApplication {

    private static final Logger log = LoggerFactory.getLogger(MatchBoxApplication.class);

    public static void main(String[] args) {
        log.info("STARTING THE APPLICATION");
        SpringApplication.run(MatchBoxApplication.class, args);
        log.info("APPLICATION STARTED");
    }
}
