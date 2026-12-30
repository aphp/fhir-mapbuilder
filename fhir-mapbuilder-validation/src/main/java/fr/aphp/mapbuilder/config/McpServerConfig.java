package fr.aphp.mapbuilder.config;

import fr.aphp.mapbuilder.core.Engine;
import fr.aphp.mapbuilder.core.FhirPathEvaluations;
import fr.aphp.mapbuilder.core.ValidationRuns;
import fr.aphp.mapbuilder.mcp.AgentTools;
import io.modelcontextprotocol.json.McpJsonDefaults;
import io.modelcontextprotocol.json.McpJsonMapper;
import io.modelcontextprotocol.server.McpServer;
import io.modelcontextprotocol.server.McpStatelessSyncServer;
import io.modelcontextprotocol.server.transport.HttpServletStatelessServerTransport;
import java.util.Objects;
import org.springframework.boot.web.servlet.ServletRegistrationBean;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

/**
 * The agent tools over MCP (ADR 0011): the stateless HTTP transport of the plain MCP Java SDK, served as a servlet on
 * {@code /mcp} of the validation server's port, behind the {@link ApiTokenFilter} like every endpoint but
 * {@code /health}.
 */
@Configuration
public class McpServerConfig {

    static final String ENDPOINT = "/mcp";

    @Bean
    public HttpServletStatelessServerTransport mcpTransport() {
        return HttpServletStatelessServerTransport.builder()
                .messageEndpoint(ENDPOINT)
                .build();
    }

    @Bean(destroyMethod = "close")
    public McpStatelessSyncServer mcpServer(
            HttpServletStatelessServerTransport mcpTransport,
            ValidationRuns runs,
            FhirPathEvaluations evaluations,
            Engine engine) {
        McpJsonMapper json = McpJsonDefaults.getMapper();
        // The jar's version, when run from the jar
        String version =
                Objects.requireNonNullElse(McpServerConfig.class.getPackage().getImplementationVersion(), "dev");
        return McpServer.sync(mcpTransport)
                .serverInfo("fhir-mapbuilder", version)
                .jsonMapper(json)
                // The servlet transport already blocks its request thread on the answer: no second thread per call
                .immediateExecution(true)
                .tools(new AgentTools(runs, evaluations, engine, json).specifications())
                .build();
    }

    // The server bean is a dependency so that the transport has its handler before the first request
    @Bean
    public ServletRegistrationBean<HttpServletStatelessServerTransport> mcpServlet(
            HttpServletStatelessServerTransport mcpTransport, McpStatelessSyncServer mcpServer) {
        return new ServletRegistrationBean<>(mcpTransport, ENDPOINT);
    }
}
